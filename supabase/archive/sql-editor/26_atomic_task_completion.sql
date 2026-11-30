
BEGIN;

-- =====================================================
-- 1. Usunięcie bezpośrednich polityk zapisu historii
--    Zachowujemy polityki SELECT.
--    Zapis będzie możliwy przez dedykowane RPC.
-- =====================================================

DO $$
DECLARE
  policy_record record;
BEGIN
  FOR policy_record IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'task_history'
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  LOOP
    EXECUTE format(
      'DROP POLICY %I ON public.task_history',
      policy_record.policyname
    );
  END LOOP;
END;
$$;


-- =====================================================
-- 2. Atomowe wykonanie lub cofnięcie wykonania zadania
-- =====================================================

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
  v_user_id uuid;
  v_task public.tasks%ROWTYPE;
  v_history public.task_history%ROWTYPE;
  v_updated_task public.tasks%ROWTYPE;
  v_is_admin boolean;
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

  IF p_task_client_id IS NULL OR p_task_client_id = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora zadania.';
  END IF;

  IF p_history_client_id IS NULL OR p_history_client_id = '' THEN
    RAISE EXCEPTION 'Brak identyfikatora wpisu historii.';
  END IF;

  IF p_completed_date IS NULL THEN
    RAISE EXCEPTION 'Brak daty wykonania zadania.';
  END IF;

  -- Blokada rekordu zapobiega równoczesnym zmianom.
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

  -- Idempotencja: ponowienie tego samego wykonania
  -- nie może utworzyć kolejnego wpisu historii.
  IF NOT p_undo AND EXISTS (
    SELECT 1
    FROM public.task_history
    WHERE household_id = p_household_id
      AND client_id = p_history_client_id
  ) THEN
    RETURN jsonb_build_object(
      'status', 'already_processed',
      'task_id', v_task.id,
      'client_id', v_task.client_id,
      'row_version', v_task.row_version
    );
  END IF;

  -- Kontrola wersji.
  IF v_task.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT: Zadanie zostało wcześniej zmienione przez inną osobę.'
      USING ERRCODE = '40001',
            DETAIL = jsonb_build_object(
              'expected_version', p_expected_version,
              'current_version', v_task.row_version,
              'task_client_id', v_task.client_id
            )::text;
  END IF;

  IF NOT p_undo THEN

    -- Nie pozwalamy na ponowne wykonanie zadania
    -- w tej samej dacie.
    IF v_task.last_done_date = p_completed_date THEN
      RAISE EXCEPTION 'Zadanie zostało już oznaczone jako wykonane tego dnia.'
        USING ERRCODE = '23505';
    END IF;

    IF p_next_due_date IS NULL THEN
      RAISE EXCEPTION 'Brak następnego terminu zadania.';
    END IF;

    -- Aktualizacja zadania.
    UPDATE public.tasks
    SET
      last_done_date = p_completed_date,
      previous_due_date = v_task.next_due_date,
      next_due_date = p_next_due_date
    WHERE id = v_task.id
    RETURNING * INTO v_updated_task;

    -- Historia powstaje w tej samej transakcji.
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

    -- Cofnięcie wykonania może wykonać autor wpisu
    -- albo administrator/właściciel gospodarstwa.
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
      AND completed_date = p_completed_date
      AND (
        client_id = p_history_client_id
        OR completed_by = v_user_id
        OR COALESCE(v_is_admin, false)
      )
    ORDER BY completed_at DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Nie znaleziono wpisu historii, który można cofnąć.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_task.last_done_date IS DISTINCT FROM p_completed_date THEN
      RAISE EXCEPTION 'Stan zadania zmienił się. Odśwież dane przed cofnięciem.'
        USING ERRCODE = '40001';
    END IF;

    -- Przywrócenie terminu i usunięcie wpisu historii.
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
$$;


-- =====================================================
-- 3. Uprawnienia do RPC
-- =====================================================

REVOKE ALL ON FUNCTION public.set_task_completion(
  uuid,
  text,
  bigint,
  text,
  date,
  date,
  date,
  boolean
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.set_task_completion(
  uuid,
  text,
  bigint,
  text,
  date,
  date,
  date,
  boolean
) FROM anon;

GRANT EXECUTE ON FUNCTION public.set_task_completion(
  uuid,
  text,
  bigint,
  text,
  date,
  date,
  date,
  boolean
) TO authenticated;

COMMIT;
