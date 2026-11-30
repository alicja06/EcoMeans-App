
-- 1. Zapis nowego zadania lub aktualizacja istniejącego.
-- expected_version = NULL oznacza nowe zadanie.
-- Przy aktualizacji wymagamy zgodnej row_version.

CREATE OR REPLACE FUNCTION public.save_household_task(
  p_household_id uuid,
  p_client_id text,
  p_expected_version bigint,
  p_task jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_task public.tasks%ROWTYPE;
  v_assigned_to uuid;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa';
  END IF;

  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora zadania';
  END IF;

  IF p_task IS NULL OR jsonb_typeof(p_task) <> 'object' THEN
    RAISE EXCEPTION 'Nieprawidłowe dane zadania';
  END IF;

  IF NULLIF(btrim(p_task->>'title'), '') IS NULL THEN
    RAISE EXCEPTION 'Nazwa zadania jest wymagana';
  END IF;

  IF NULLIF(p_task->>'next_due_date', '') IS NULL THEN
    RAISE EXCEPTION 'Data kolejnego wykonania jest wymagana';
  END IF;

  v_assigned_to := NULLIF(p_task->>'assigned_to', '')::uuid;

  IF p_expected_version IS NULL THEN
    -- Idempotencja: ponowiona próba dodania tego samego zadania
    -- nie tworzy drugiego rekordu.
    SELECT *
    INTO v_task
    FROM public.tasks
    WHERE household_id = p_household_id
      AND client_id = p_client_id
    FOR UPDATE;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'already_exists',
        'id', v_task.id,
        'client_id', v_task.client_id,
        'row_version', v_task.row_version
      );
    END IF;

    INSERT INTO public.tasks (
      household_id,
      client_id,
      created_by,
      title,
      description,
      room_id,
      frequency,
      custom_days,
      custom_rule,
      next_due_date,
      last_done_date,
      previous_due_date,
      minutes,
      is_active,
      library_id,
      schedule_note,
      assigned_to,
      source
    )
    VALUES (
      p_household_id,
      p_client_id,
      v_user_id,
      p_task->>'title',
      p_task->>'description',
      p_task->>'room_id',
      p_task->>'frequency',
      NULLIF(p_task->>'custom_days', '')::integer,
      p_task->'custom_rule',
      (p_task->>'next_due_date')::date,
      NULLIF(p_task->>'last_done_date', '')::date,
      NULLIF(p_task->>'previous_due_date', '')::date,
      COALESCE(NULLIF(p_task->>'minutes', '')::integer, 15),
      COALESCE((p_task->>'is_active')::boolean, true),
      p_task->>'library_id',
      p_task->>'schedule_note',
      v_assigned_to,
      COALESCE(p_task->>'source', 'user')
    )
    RETURNING * INTO v_task;

    RETURN jsonb_build_object(
      'status', 'created',
      'id', v_task.id,
      'client_id', v_task.client_id,
      'row_version', v_task.row_version
    );
  END IF;

  -- Aktualizacja istniejącego zadania.
  SELECT *
  INTO v_task
  FROM public.tasks
  WHERE household_id = p_household_id
    AND client_id = p_client_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Zadanie nie istnieje lub zostało usunięte';
  END IF;

  IF v_task.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  UPDATE public.tasks
  SET
    title = p_task->>'title',
    description = CASE
      WHEN p_task ? 'description' THEN p_task->>'description'
      ELSE v_task.description
    END,
    room_id = CASE
      WHEN p_task ? 'room_id' THEN p_task->>'room_id'
      ELSE v_task.room_id
    END,
    frequency = COALESCE(p_task->>'frequency', v_task.frequency),
    custom_days = CASE
      WHEN p_task ? 'custom_days'
        THEN NULLIF(p_task->>'custom_days', '')::integer
      ELSE v_task.custom_days
    END,
    custom_rule = CASE
      WHEN p_task ? 'custom_rule' THEN p_task->'custom_rule'
      ELSE v_task.custom_rule
    END,
    next_due_date = (p_task->>'next_due_date')::date,
    last_done_date = CASE
      WHEN p_task ? 'last_done_date'
        THEN NULLIF(p_task->>'last_done_date', '')::date
      ELSE v_task.last_done_date
    END,
    previous_due_date = CASE
      WHEN p_task ? 'previous_due_date'
        THEN NULLIF(p_task->>'previous_due_date', '')::date
      ELSE v_task.previous_due_date
    END,
    minutes = COALESCE(
      NULLIF(p_task->>'minutes', '')::integer,
      v_task.minutes
    ),
    is_active = COALESCE(
      (p_task->>'is_active')::boolean,
      v_task.is_active
    ),
    library_id = CASE
      WHEN p_task ? 'library_id' THEN p_task->>'library_id'
      ELSE v_task.library_id
    END,
    schedule_note = CASE
      WHEN p_task ? 'schedule_note' THEN p_task->>'schedule_note'
      ELSE v_task.schedule_note
    END,
    assigned_to = CASE
      WHEN p_task ? 'assigned_to' THEN v_assigned_to
      ELSE v_task.assigned_to
    END,
    source = COALESCE(p_task->>'source', v_task.source)
  WHERE id = v_task.id
  RETURNING * INTO v_task;

  RETURN jsonb_build_object(
    'status', 'updated',
    'id', v_task.id,
    'client_id', v_task.client_id,
    'row_version', v_task.row_version
  );
END;
$$;


-- 2. Usunięcie zadania bez kasowania jego historii.
-- Zadanie otrzymuje deleted_at, a zadanie z biblioteki
-- trafia dodatkowo na listę wykluczonych zadań gospodarstwa.

CREATE OR REPLACE FUNCTION public.delete_household_task(
  p_household_id uuid,
  p_client_id text,
  p_expected_version bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_task public.tasks%ROWTYPE;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa';
  END IF;

  SELECT *
  INTO v_task
  FROM public.tasks
  WHERE household_id = p_household_id
    AND client_id = p_client_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'already_deleted');
  END IF;

  IF v_task.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  UPDATE public.tasks
  SET
    deleted_at = pg_catalog.now(),
    is_active = false
  WHERE id = v_task.id;

  IF v_task.library_id IS NOT NULL THEN
    UPDATE public.households
    SET excluded_library_task_ids = (
      SELECT COALESCE(
        pg_catalog.array_agg(DISTINCT item),
        ARRAY[]::text[]
      )
      FROM pg_catalog.unnest(
        COALESCE(excluded_library_task_ids, ARRAY[]::text[])
        || ARRAY[v_task.library_id]
      ) AS item
    )
    WHERE id = p_household_id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'deleted',
    'client_id', v_task.client_id
  );
END;
$$;


-- 3. Uprawnienia: wyłącznie zalogowani użytkownicy.
REVOKE ALL ON FUNCTION public.save_household_task(
  uuid, text, bigint, jsonb
) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.delete_household_task(
  uuid, text, bigint
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.save_household_task(
  uuid, text, bigint, jsonb
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.delete_household_task(
  uuid, text, bigint
) TO authenticated;
