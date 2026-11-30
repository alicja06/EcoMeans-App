-- Canonical definitions for application household RPCs.
-- Historical SQL Editor copies remain in archive/sql-editor and are not deployable.

BEGIN;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shopping_items ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_household_member(
  target_household_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.household_members AS hm
    WHERE hm.household_id = target_household_id
      AND hm.user_id = (SELECT auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.has_household_role(
  target_household_id uuid,
  allowed_roles text[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.household_members AS hm
    WHERE hm.household_id = target_household_id
      AND hm.user_id = (SELECT auth.uid())
      AND hm.role = ANY(allowed_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.create_household(
  household_name text DEFAULT 'Moje gospodarstwo'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  new_household_id uuid;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Musisz być zalogowany.'
      USING ERRCODE = '28000';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.household_members
    WHERE user_id = current_user_id
  ) THEN
    RAISE EXCEPTION 'Należysz już do gospodarstwa domowego.'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.households (name, created_by)
  VALUES (
    COALESCE(NULLIF(BTRIM(household_name), ''), 'Moje gospodarstwo'),
    current_user_id
  )
  RETURNING id INTO new_household_id;

  INSERT INTO public.household_members (household_id, user_id, role)
  VALUES (new_household_id, current_user_id, 'owner');

  RETURN new_household_id;
END;
$$;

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
  v_user_id uuid := auth.uid();
  v_task public.tasks%ROWTYPE;
  v_assigned_to uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa'
      USING ERRCODE = '42501';
  END IF;

  IF p_client_id IS NULL OR BTRIM(p_client_id) = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora zadania';
  END IF;

  IF p_task IS NULL OR jsonb_typeof(p_task) <> 'object' THEN
    RAISE EXCEPTION 'Nieprawidłowe dane zadania';
  END IF;

  IF NULLIF(BTRIM(p_task->>'title'), '') IS NULL THEN
    RAISE EXCEPTION 'Nazwa zadania jest wymagana';
  END IF;

  IF NULLIF(p_task->>'next_due_date', '') IS NULL THEN
    RAISE EXCEPTION 'Data kolejnego wykonania jest wymagana';
  END IF;

  v_assigned_to := NULLIF(p_task->>'assigned_to', '')::uuid;

  IF p_expected_version IS NULL THEN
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

  SELECT *
  INTO v_task
  FROM public.tasks
  WHERE household_id = p_household_id
    AND client_id = p_client_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Zadanie nie istnieje lub zostało usunięte'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_task.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT'
      USING ERRCODE = '40001';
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
  v_task public.tasks%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.has_household_role(
    p_household_id,
    ARRAY['owner', 'admin']::text[]
  ) THEN
    RAISE EXCEPTION 'Tylko właściciel lub administrator może usunąć zadanie'
      USING ERRCODE = '42501';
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

  IF v_task.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT'
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.tasks
  SET deleted_at = pg_catalog.now(), is_active = false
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

CREATE OR REPLACE FUNCTION public.save_shopping_item(
  p_household_id uuid,
  p_client_id text,
  p_expected_version bigint,
  p_item jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_item public.shopping_items%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa'
      USING ERRCODE = '42501';
  END IF;

  IF p_client_id IS NULL OR BTRIM(p_client_id) = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora pozycji';
  END IF;

  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    RAISE EXCEPTION 'Nieprawidłowe dane pozycji';
  END IF;

  IF NULLIF(BTRIM(p_item->>'name'), '') IS NULL THEN
    RAISE EXCEPTION 'Nazwa produktu jest wymagana';
  END IF;

  IF p_expected_version IS NULL THEN
    SELECT *
    INTO v_item
    FROM public.shopping_items
    WHERE household_id = p_household_id
      AND client_id = p_client_id
    FOR UPDATE;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'status', 'already_exists',
        'id', v_item.id,
        'client_id', v_item.client_id,
        'row_version', v_item.row_version
      );
    END IF;

    INSERT INTO public.shopping_items (
      household_id, client_id, created_by, name, product_id, bought
    )
    VALUES (
      p_household_id,
      p_client_id,
      v_user_id,
      p_item->>'name',
      p_item->>'product_id',
      COALESCE((p_item->>'bought')::boolean, false)
    )
    RETURNING * INTO v_item;

    RETURN jsonb_build_object(
      'status', 'created',
      'id', v_item.id,
      'client_id', v_item.client_id,
      'row_version', v_item.row_version
    );
  END IF;

  SELECT *
  INTO v_item
  FROM public.shopping_items
  WHERE household_id = p_household_id
    AND client_id = p_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pozycja listy zakupów nie istnieje'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_item.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT'
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.shopping_items
  SET
    name = p_item->>'name',
    product_id = CASE
      WHEN p_item ? 'product_id' THEN p_item->>'product_id'
      ELSE v_item.product_id
    END,
    bought = CASE
      WHEN p_item ? 'bought' THEN (p_item->>'bought')::boolean
      ELSE v_item.bought
    END
  WHERE id = v_item.id
  RETURNING * INTO v_item;

  RETURN jsonb_build_object(
    'status', 'updated',
    'id', v_item.id,
    'client_id', v_item.client_id,
    'row_version', v_item.row_version
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_shopping_item(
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
  v_item public.shopping_items%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_item
  FROM public.shopping_items
  WHERE household_id = p_household_id
    AND client_id = p_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'already_deleted');
  END IF;

  IF v_item.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT'
      USING ERRCODE = '40001';
  END IF;

  DELETE FROM public.shopping_items WHERE id = v_item.id;

  RETURN jsonb_build_object(
    'status', 'deleted',
    'client_id', v_item.client_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_bought_shopping_items(
  p_household_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.shopping_items
  WHERE household_id = p_household_id
    AND bought = true;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'status', 'cleared',
    'deleted_count', v_deleted_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_household_settings(
  p_household_id uuid,
  p_expected_version bigint,
  p_home_profile jsonb,
  p_excluded_library_task_ids text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_household public.households%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa'
      USING ERRCODE = '42501';
  END IF;

  IF p_home_profile IS NULL
     OR jsonb_typeof(p_home_profile) <> 'object' THEN
    RAISE EXCEPTION 'Nieprawidłowy profil gospodarstwa';
  END IF;

  SELECT *
  INTO v_household
  FROM public.households
  WHERE id = p_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gospodarstwo nie istnieje'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_household.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT'
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.households
  SET
    home_profile = p_home_profile,
    excluded_library_task_ids = COALESCE(
      p_excluded_library_task_ids,
      ARRAY[]::text[]
    )
  WHERE id = p_household_id
  RETURNING * INTO v_household;

  RETURN jsonb_build_object(
    'status', 'updated',
    'household_id', v_household.id,
    'row_version', v_household.row_version
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_task_completion(
  p_household_id uuid,
  p_task_client_id text,
  p_expected_version bigint,
  p_history_client_id text,
  p_completed_date date,
  p_next_due_date date DEFAULT NULL,
  p_previous_due_date date DEFAULT NULL,
  p_undo boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_task public.tasks%ROWTYPE;
  v_history public.task_history%ROWTYPE;
  v_updated_task public.tasks%ROWTYPE;
  v_is_admin boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Użytkownik nie jest zalogowany.'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do tego gospodarstwa.'
      USING ERRCODE = '42501';
  END IF;

  IF p_task_client_id IS NULL OR p_task_client_id = ''
     OR p_history_client_id IS NULL OR p_history_client_id = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora zadania lub historii.';
  END IF;

  IF p_completed_date IS NULL THEN
    RAISE EXCEPTION 'Brak daty wykonania zadania.';
  END IF;

  SELECT *
  INTO v_task
  FROM public.tasks
  WHERE household_id = p_household_id
    AND client_id = p_task_client_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nie znaleziono aktywnego zadania.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT p_undo THEN
    SELECT *
    INTO v_history
    FROM public.task_history
    WHERE household_id = p_household_id
      AND client_id = p_history_client_id;

    IF FOUND THEN
      IF v_history.task_id = v_task.id
         AND v_history.completed_date = p_completed_date THEN
        RETURN jsonb_build_object(
          'status', 'already_processed',
          'task_id', v_task.id,
          'client_id', v_task.client_id,
          'row_version', v_task.row_version
        );
      END IF;

      RAISE EXCEPTION 'Identyfikator historii został już użyty.'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_task.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT: Zadanie zostało wcześniej zmienione przez inną osobę.'
      USING ERRCODE = '40001',
            DETAIL = jsonb_build_object(
              'expected_version', p_expected_version,
              'current_version', v_task.row_version,
              'task_client_id', v_task.client_id
            )::text;
  END IF;

  IF NOT p_undo THEN
    IF v_task.last_done_date = p_completed_date THEN
      RAISE EXCEPTION 'Zadanie zostało już oznaczone jako wykonane tego dnia.'
        USING ERRCODE = '23505';
    END IF;

    IF p_next_due_date IS NULL THEN
      RAISE EXCEPTION 'Brak następnego terminu zadania.';
    END IF;

    UPDATE public.tasks
    SET
      last_done_date = p_completed_date,
      previous_due_date = v_task.next_due_date,
      next_due_date = p_next_due_date
    WHERE id = v_task.id
    RETURNING * INTO v_updated_task;

    INSERT INTO public.task_history (
      task_id,
      household_id,
      completed_by,
      completed_at,
      completed_date,
      task_title,
      room_id,
      client_id
    )
    VALUES (
      v_task.id,
      p_household_id,
      v_user_id,
      now(),
      p_completed_date,
      v_task.title,
      v_task.room_id,
      p_history_client_id
    );
  ELSE
    SELECT public.has_household_role(
      p_household_id,
      ARRAY['owner', 'admin']::text[]
    )
    INTO v_is_admin;

    SELECT *
    INTO v_history
    FROM public.task_history
    WHERE household_id = p_household_id
      AND task_id = v_task.id
      AND client_id = p_history_client_id
      AND completed_date = p_completed_date
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Nie znaleziono wskazanego wpisu historii.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_history.completed_by IS DISTINCT FROM v_user_id
       AND NOT COALESCE(v_is_admin, false) THEN
      RAISE EXCEPTION 'Nie masz uprawnień do cofnięcia tego wpisu.'
        USING ERRCODE = '42501';
    END IF;

    IF v_task.last_done_date IS DISTINCT FROM p_completed_date THEN
      RAISE EXCEPTION 'Stan zadania zmienił się. Odśwież dane przed cofnięciem.'
        USING ERRCODE = '40001';
    END IF;

    UPDATE public.tasks
    SET
      last_done_date = NULL,
      next_due_date = COALESCE(
        v_task.previous_due_date,
        p_previous_due_date,
        v_task.next_due_date
      ),
      previous_due_date = NULL
    WHERE id = v_task.id
    RETURNING * INTO v_updated_task;

    DELETE FROM public.task_history WHERE id = v_history.id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'success',
    'task_id', v_updated_task.id,
    'client_id', v_updated_task.client_id,
    'row_version', v_updated_task.row_version,
    'last_done_date', v_updated_task.last_done_date,
    'next_due_date', v_updated_task.next_due_date,
    'previous_due_date', v_updated_task.previous_due_date
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_household_plan(
  p_household_id uuid,
  p_expected_version bigint,
  p_home_profile jsonb,
  p_excluded_library_task_ids text[],
  p_tasks jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_household public.households%ROWTYPE;
  v_saved_count integer := 0;
  v_deleted_count integer := 0;
  v_task jsonb;
  v_client_ids text[];
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'HOUSEHOLD_ACCESS_DENIED'
      USING ERRCODE = '42501';
  END IF;

  IF p_home_profile IS NULL
     OR jsonb_typeof(p_home_profile) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_HOME_PROFILE'
      USING ERRCODE = '22023';
  END IF;

  IF p_tasks IS NULL OR jsonb_typeof(p_tasks) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_TASKS_ARRAY'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_household
  FROM public.households
  WHERE id = p_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOUSEHOLD_NOT_FOUND'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_household.row_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT'
      USING ERRCODE = '40001';
  END IF;

  SELECT COALESCE(
    array_agg(value->>'client_id'),
    ARRAY[]::text[]
  )
  INTO v_client_ids
  FROM jsonb_array_elements(p_tasks)
  WHERE value->>'client_id' IS NOT NULL;

  IF cardinality(v_client_ids) <>
     (SELECT count(*) FROM jsonb_array_elements(p_tasks)) THEN
    RAISE EXCEPTION 'INVALID_TASK_CLIENT_ID'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_client_ids) AS ids(client_id)
    GROUP BY client_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_TASK_CLIENT_ID'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.households
  SET
    home_profile = p_home_profile,
    excluded_library_task_ids =
      COALESCE(p_excluded_library_task_ids, ARRAY[]::text[])
  WHERE id = p_household_id;

  FOR v_task IN
    SELECT value FROM jsonb_array_elements(p_tasks)
  LOOP
    IF v_task->>'source' IS DISTINCT FROM 'plan' THEN
      RAISE EXCEPTION 'INVALID_PLAN_TASK_SOURCE'
        USING ERRCODE = '22023';
    END IF;

    IF NULLIF(BTRIM(v_task->>'title'), '') IS NULL
       OR NULLIF(v_task->>'next_due_date', '') IS NULL THEN
      RAISE EXCEPTION 'INVALID_PLAN_TASK'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.tasks (
      household_id,
      created_by,
      client_id,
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
      v_user_id,
      v_task->>'client_id',
      v_task->>'title',
      NULL,
      v_task->>'room_id',
      v_task->>'frequency',
      NULLIF(v_task->>'custom_days', '')::integer,
      v_task->'custom_rule',
      (v_task->>'next_due_date')::date,
      NULLIF(v_task->>'last_done_date', '')::date,
      NULLIF(v_task->>'previous_due_date', '')::date,
      COALESCE(NULLIF(v_task->>'minutes', '')::integer, 15),
      COALESCE((v_task->>'is_active')::boolean, true),
      v_task->>'library_id',
      v_task->>'schedule_note',
      NULLIF(v_task->>'assigned_to', '')::uuid,
      'plan'
    )
    ON CONFLICT (household_id, client_id)
      WHERE client_id IS NOT NULL
    DO UPDATE SET
      title = EXCLUDED.title,
      room_id = EXCLUDED.room_id,
      frequency = EXCLUDED.frequency,
      custom_days = EXCLUDED.custom_days,
      custom_rule = EXCLUDED.custom_rule,
      next_due_date = EXCLUDED.next_due_date,
      last_done_date = EXCLUDED.last_done_date,
      previous_due_date = EXCLUDED.previous_due_date,
      minutes = EXCLUDED.minutes,
      is_active = EXCLUDED.is_active,
      library_id = EXCLUDED.library_id,
      schedule_note = EXCLUDED.schedule_note,
      assigned_to = EXCLUDED.assigned_to,
      deleted_at = NULL
    WHERE public.tasks.source = 'plan';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PLAN_TASK_ID_CONFLICT'
        USING ERRCODE = '23505';
    END IF;

    v_saved_count := v_saved_count + 1;
  END LOOP;

  UPDATE public.tasks
  SET deleted_at = now(), is_active = false
  WHERE household_id = p_household_id
    AND source = 'plan'
    AND deleted_at IS NULL
    AND NOT (client_id = ANY(v_client_ids));

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  SELECT row_version
  INTO v_household.row_version
  FROM public.households
  WHERE id = p_household_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'row_version', v_household.row_version,
    'saved_count', v_saved_count,
    'deleted_count', v_deleted_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_task_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.tasks
    WHERE id = NEW.task_id
      AND household_id = NEW.household_id
  ) THEN
    RAISE EXCEPTION 'Zadanie nie należy do wskazanego gospodarstwa.';
  END IF;

  IF NEW.completed_by IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.household_members
       WHERE household_id = NEW.household_id
         AND user_id = NEW.completed_by
     ) THEN
    RAISE EXCEPTION 'Osoba wykonująca zadanie nie należy do tego gospodarstwa.';
  END IF;

  RETURN NEW;
END;
$$;

-- Writes are made through the RPCs above; retain direct read policies.
DO $$
DECLARE
  policy_row record;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('households', 'tasks', 'task_history', 'shopping_items')
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  LOOP
    EXECUTE format(
      'DROP POLICY %I ON %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.is_household_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_household_role(uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_household(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_household_task(uuid, text, bigint, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_household_task(uuid, text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_shopping_item(uuid, text, bigint, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_shopping_item(uuid, text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clear_bought_shopping_items(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_household_settings(uuid, bigint, jsonb, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_task_completion(uuid, text, bigint, text, date, date, date, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.apply_household_plan(uuid, bigint, jsonb, text[], jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_household_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_household_role(uuid, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_household(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_household_task(uuid, text, bigint, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_household_task(uuid, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_shopping_item(uuid, text, bigint, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_shopping_item(uuid, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_bought_shopping_items(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_household_settings(uuid, bigint, jsonb, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_task_completion(uuid, text, bigint, text, date, date, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_household_plan(uuid, bigint, jsonb, text[], jsonb) TO authenticated;

COMMIT;
