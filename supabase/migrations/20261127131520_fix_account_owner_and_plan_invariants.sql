BEGIN;

-- Preserve household data and author references when an auth user is removed.
ALTER TABLE public.households
  ALTER COLUMN created_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS households_created_by_fkey,
  ADD CONSTRAINT households_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.tasks
  ALTER COLUMN created_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS tasks_created_by_fkey,
  ADD CONSTRAINT tasks_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.shopping_items
  ALTER COLUMN created_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS shopping_items_created_by_fkey,
  ADD CONSTRAINT shopping_items_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.household_invitations
  ALTER COLUMN invited_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS household_invitations_invited_by_fkey,
  ADD CONSTRAINT household_invitations_invited_by_fkey
    FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.household_invite_codes
  ALTER COLUMN created_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS household_invite_codes_created_by_fkey,
  ADD CONSTRAINT household_invite_codes_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.task_history
  ALTER COLUMN completed_by DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS task_history_completed_by_fkey,
  ADD CONSTRAINT task_history_completed_by_fkey
    FOREIGN KEY (completed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- Reconcile legacy ownership before enforcing the same invariant on new writes.
SELECT pg_catalog.set_config('app.allow_household_owner_update', 'on', true);

WITH replacement_owners AS (
  SELECT DISTINCT ON (h.id)
    h.id AS household_id,
    hm.user_id
  FROM public.households AS h
  JOIN public.household_members AS hm
    ON hm.household_id = h.id
  WHERE h.owner_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.household_members AS current_owner
      WHERE current_owner.household_id = h.id
        AND current_owner.user_id = h.owner_id
    )
  ORDER BY h.id, (hm.role = 'admin') DESC, hm.user_id
)
UPDATE public.households AS h
SET owner_id = replacement_owners.user_id
FROM replacement_owners
WHERE h.id = replacement_owners.household_id;

UPDATE public.households AS h
SET owner_id = NULL
WHERE h.owner_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.household_members AS hm
    WHERE hm.household_id = h.id
      AND hm.user_id = h.owner_id
  );

WITH legacy_owners AS (
  SELECT DISTINCT ON (hm.household_id)
    hm.household_id,
    hm.user_id
  FROM public.household_members AS hm
  JOIN public.households AS h ON h.id = hm.household_id
  WHERE h.owner_id IS NULL
  ORDER BY
    hm.household_id,
    (hm.role = 'owner') DESC,
    (hm.role = 'admin') DESC,
    hm.user_id
)
UPDATE public.households AS h
SET owner_id = legacy_owners.user_id
FROM legacy_owners
WHERE h.id = legacy_owners.household_id
  AND h.owner_id IS NULL;

UPDATE public.household_members AS hm
SET role = 'member'
FROM public.households AS h
WHERE h.id = hm.household_id
  AND hm.role = 'owner'
  AND hm.user_id IS DISTINCT FROM h.owner_id;

UPDATE public.household_members AS hm
SET role = 'owner'
FROM public.households AS h
WHERE h.id = hm.household_id
  AND hm.user_id = h.owner_id
  AND hm.role IS DISTINCT FROM 'owner';

SELECT pg_catalog.set_config('app.allow_household_owner_update', 'off', true);

CREATE OR REPLACE FUNCTION public.set_first_household_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM pg_catalog.set_config(
    'app.allow_household_owner_update',
    'on',
    true
  );

  UPDATE public.households
  SET owner_id = NEW.user_id
  WHERE id = NEW.household_id
    AND owner_id IS NULL
    AND (
      SELECT count(*)
      FROM public.household_members
      WHERE household_id = NEW.household_id
    ) = 1;

  IF FOUND THEN
    UPDATE public.household_members
    SET role = 'owner'
    WHERE id = NEW.id;
  END IF;

  PERFORM pg_catalog.set_config(
    'app.allow_household_owner_update',
    'off',
    true
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.transfer_household_owner_before_member_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  current_owner_id uuid;
  next_owner_id uuid;
BEGIN
  SELECT h.owner_id
  INTO current_owner_id
  FROM public.households AS h
  WHERE h.id = OLD.household_id
  FOR UPDATE;

  IF current_owner_id IS DISTINCT FROM OLD.user_id
     AND NOT (current_owner_id IS NULL AND OLD.role = 'owner') THEN
    RETURN OLD;
  END IF;

  SELECT hm.user_id
  INTO next_owner_id
  FROM public.household_members AS hm
  WHERE hm.household_id = OLD.household_id
    AND hm.user_id <> OLD.user_id
  ORDER BY (hm.role = 'admin') DESC, hm.user_id
  LIMIT 1;

  IF next_owner_id IS NOT NULL THEN
    UPDATE public.household_members
    SET role = 'member'
    WHERE household_id = OLD.household_id
      AND role = 'owner'
      AND user_id NOT IN (OLD.user_id, next_owner_id);

    UPDATE public.household_members
    SET role = 'owner'
    WHERE household_id = OLD.household_id
      AND user_id = next_owner_id
      AND role IS DISTINCT FROM 'owner';
  END IF;

  PERFORM pg_catalog.set_config(
    'app.allow_household_owner_update',
    'on',
    true
  );

  UPDATE public.households
  SET owner_id = next_owner_id
  WHERE id = OLD.household_id;

  PERFORM pg_catalog.set_config(
    'app.allow_household_owner_update',
    'off',
    true
  );

  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_household_owner(
  p_household_id uuid,
  p_owner_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  current_user_id uuid := auth.uid();
  current_owner_id uuid;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '28000';
  END IF;

  LOCK TABLE public.household_members IN SHARE ROW EXCLUSIVE MODE;

  SELECT h.owner_id
  INTO current_owner_id
  FROM public.households AS h
  WHERE h.id = p_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.household_members AS hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = current_user_id
  ) THEN
    RAISE EXCEPTION 'Household membership required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.household_members AS hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = p_owner_user_id
  ) THEN
    RAISE EXCEPTION 'Owner must be a household member'
      USING ERRCODE = '23503';
  END IF;

  IF current_owner_id IS NOT NULL
     AND current_owner_id IS DISTINCT FROM current_user_id THEN
    RAISE EXCEPTION 'Only the current owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.household_members
  SET role = 'member'
  WHERE household_id = p_household_id
    AND user_id <> p_owner_user_id
    AND role = 'owner';

  UPDATE public.household_members
  SET role = 'owner'
  WHERE household_id = p_household_id
    AND user_id = p_owner_user_id
    AND role IS DISTINCT FROM 'owner';

  IF current_owner_id IS DISTINCT FROM p_owner_user_id THEN
    PERFORM pg_catalog.set_config(
      'app.allow_household_owner_update',
      'on',
      true
    );

    UPDATE public.households
    SET owner_id = p_owner_user_id
    WHERE id = p_household_id;

    PERFORM pg_catalog.set_config(
      'app.allow_household_owner_update',
      'off',
      true
    );
  END IF;

  RETURN p_owner_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_task_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.household_id IS DISTINCT FROM OLD.household_id THEN
      RAISE EXCEPTION 'Nie można przenosić zadania do innego gospodarstwa.';
    END IF;

    IF NEW.created_by IS DISTINCT FROM OLD.created_by
       AND (
         auth.role() IS DISTINCT FROM 'service_role'
         OR NEW.created_by IS NOT NULL
       ) THEN
      RAISE EXCEPTION 'Nie można zmieniać autora zadania.';
    END IF;
  END IF;

  IF NEW.assigned_to IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.household_members
       WHERE household_id = NEW.household_id
         AND user_id = NEW.assigned_to
     ) THEN
    RAISE EXCEPTION 'Przypisana osoba nie należy do tego gospodarstwa.';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_task_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.tasks
    WHERE id = NEW.task_id
      AND household_id = NEW.household_id
  ) THEN
    RAISE EXCEPTION 'Zadanie nie należy do wskazanego gospodarstwa.';
  END IF;

  IF NEW.completed_by IS NULL THEN
    IF TG_OP <> 'UPDATE'
       OR auth.role() IS DISTINCT FROM 'service_role' THEN
      RAISE EXCEPTION 'Osoba wykonująca zadanie jest wymagana.';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM public.household_members
    WHERE household_id = NEW.household_id
      AND user_id = NEW.completed_by
  ) THEN
    RAISE EXCEPTION 'Osoba wykonująca zadanie nie należy do tego gospodarstwa.';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prepare_account_deletion(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  target_household_id uuid;
  next_owner_id uuid;
  has_other_members boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User id is required'
      USING ERRCODE = '22004';
  END IF;

  LOCK TABLE public.household_members IN SHARE ROW EXCLUSIVE MODE;

  FOR target_household_id IN
    SELECT h.id
    FROM public.households AS h
    WHERE h.owner_id = p_user_id
       OR EXISTS (
         SELECT 1
         FROM public.household_members AS hm
         WHERE hm.household_id = h.id
           AND hm.user_id = p_user_id
       )
    ORDER BY h.id
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM public.household_members AS hm
      WHERE hm.household_id = target_household_id
        AND hm.user_id <> p_user_id
    )
    INTO has_other_members;

    IF has_other_members THEN
      DELETE FROM public.household_members
      WHERE household_id = target_household_id
        AND user_id = p_user_id;

      IF EXISTS (
        SELECT 1
        FROM public.households AS h
        WHERE h.id = target_household_id
          AND h.owner_id = p_user_id
      ) THEN
        next_owner_id := NULL;

        SELECT hm.user_id
        INTO next_owner_id
        FROM public.household_members AS hm
        WHERE hm.household_id = target_household_id
          AND hm.user_id <> p_user_id
        ORDER BY (hm.role = 'admin') DESC, hm.user_id
        LIMIT 1;

        IF next_owner_id IS NOT NULL THEN
          UPDATE public.household_members
          SET role = 'member'
          WHERE household_id = target_household_id
            AND role = 'owner'
            AND user_id <> next_owner_id;

          UPDATE public.household_members
          SET role = 'owner'
          WHERE household_id = target_household_id
            AND user_id = next_owner_id
            AND role IS DISTINCT FROM 'owner';
        END IF;

        PERFORM pg_catalog.set_config(
          'app.allow_household_owner_update',
          'on',
          true
        );

        UPDATE public.households
        SET owner_id = next_owner_id
        WHERE id = target_household_id;

        PERFORM pg_catalog.set_config(
          'app.allow_household_owner_update',
          'off',
          true
        );
      END IF;
    ELSE
      DELETE FROM public.task_history
      WHERE household_id = target_household_id;

      DELETE FROM public.tasks
      WHERE household_id = target_household_id;

      DELETE FROM public.shopping_items
      WHERE household_id = target_household_id;

      DELETE FROM public.household_members
      WHERE household_id = target_household_id;

      DELETE FROM public.households
      WHERE id = target_household_id;
    END IF;
  END LOOP;

  DELETE FROM public.household_members
  WHERE user_id = p_user_id;

  UPDATE public.households
  SET created_by = NULL
  WHERE created_by = p_user_id;

  UPDATE public.tasks
  SET
    assigned_to = CASE
      WHEN assigned_to = p_user_id THEN NULL
      ELSE assigned_to
    END,
    created_by = CASE
      WHEN created_by = p_user_id THEN NULL
      ELSE created_by
    END
  WHERE assigned_to = p_user_id
     OR created_by = p_user_id;

  UPDATE public.shopping_items
  SET created_by = NULL
  WHERE created_by = p_user_id;

  UPDATE public.household_invitations
  SET invited_by = NULL
  WHERE invited_by = p_user_id;

  UPDATE public.household_invite_codes
  SET created_by = NULL
  WHERE created_by = p_user_id;

  UPDATE public.task_history
  SET completed_by = NULL
  WHERE completed_by = p_user_id;

  DELETE FROM public.profiles
  WHERE id = p_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.set_household_owner(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_household_owner(uuid, uuid)
  TO authenticated;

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

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_tasks) AS task(value)
    WHERE COALESCE((value->>'client_id') !~ '[^[:space:]]', true)
  ) THEN
    RAISE EXCEPTION 'INVALID_TASK_CLIENT_ID'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(
    array_agg(value->>'client_id'),
    ARRAY[]::text[]
  )
  INTO v_client_ids
  FROM jsonb_array_elements(p_tasks) AS task(value);

  IF EXISTS (
    SELECT 1
    FROM unnest(v_client_ids) AS ids(client_id)
    GROUP BY client_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_TASK_CLIENT_ID'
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

REVOKE ALL ON FUNCTION public.apply_household_plan(
  uuid, bigint, jsonb, text[], jsonb
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_household_plan(
  uuid, bigint, jsonb, text[], jsonb
) TO authenticated;

COMMIT;
