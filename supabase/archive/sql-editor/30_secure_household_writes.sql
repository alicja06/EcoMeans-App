
-- 1. Zachowanie dotychczasowych uprawnień:
-- zadania mogą usuwać tylko właściciele i administratorzy.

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

  IF NOT public.has_household_role(
    p_household_id,
    ARRAY['owner', 'admin']::text[]
  ) THEN
    RAISE EXCEPTION 'Tylko właściciel lub administrator może usunąć zadanie';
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


-- 2. Usunięcie bezpośrednich polityk zapisu.
-- Odczyt (SELECT) pozostaje dostępny.
-- Zmiany będą wykonywane przez przygotowane funkcje RPC.

DO $$
DECLARE
  policy_row record;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'households',
        'tasks',
        'shopping_items'
      )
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


-- 3. Potwierdzenie zachowania polityk odczytu.

SELECT
  tablename,
  policyname,
  cmd
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'households',
    'tasks',
    'shopping_items'
  )
ORDER BY tablename, cmd, policyname;
