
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
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_task public.tasks%ROWTYPE;
  v_history public.task_history%ROWTYPE;
  v_updated_task public.tasks%ROWTYPE;
  v_is_admin boolean := false;
BEGIN
  v_user_id := auth.uid();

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

  -- Blokada zadania na czas operacji.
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

  -- Idempotencja wykonania: ponowienie tej samej operacji
  -- nie tworzy drugiego wpisu historii.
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
      ELSE
        RAISE EXCEPTION 'Identyfikator historii został już użyty.'
          USING ERRCODE = '23505';
      END IF;
    END IF;
  END IF;

  -- Kontrola wersji zadania.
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

    -- Uprawnienia administratora lub właściciela.
    SELECT public.has_household_role(
      p_household_id,
      ARRAY['owner', 'admin']::text[]
    )
    INTO v_is_admin;

    -- Wyszukiwanie wyłącznie po dokładnym identyfikatorze.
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

    -- Cofnąć może autor wpisu albo administrator/właściciel.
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

    DELETE FROM public.task_history
    WHERE id = v_history.id;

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
$function$;
