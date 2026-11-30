BEGIN;

CREATE TABLE IF NOT EXISTS public.account_deletion_operations (
  user_id uuid PRIMARY KEY,
  operation_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  status text NOT NULL CHECK (status IN ('pending', 'completed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

ALTER TABLE public.account_deletion_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletion_operations
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.account_deletion_operations TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_account_deletion(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User id is required'
      USING ERRCODE = '22004';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.users
    WHERE id = p_user_id
  ) THEN
    RAISE EXCEPTION 'User not found'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.account_deletion_operations (user_id, status)
  VALUES (p_user_id, 'pending')
  ON CONFLICT (user_id) DO UPDATE
  SET
    status = 'pending',
    requested_at = clock_timestamp(),
    completed_at = NULL;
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
       AND NOT (
         (
           auth.role() IS NOT DISTINCT FROM 'service_role'
           AND NEW.created_by IS NULL
         )
         OR (
           NEW.created_by IS NULL
           AND pg_catalog.pg_trigger_depth() > 1
           AND pg_catalog.current_setting(
             'app.account_deletion_user_id',
             true
           ) IS NOT DISTINCT FROM OLD.created_by::text
         )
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

CREATE OR REPLACE FUNCTION public.guard_task_assignment_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  household_owner_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
      RETURN NEW;
    END IF;

    IF OLD.assigned_to IS NOT NULL
       AND NEW.assigned_to IS NULL
       AND pg_catalog.pg_trigger_depth() > 1
       AND pg_catalog.current_setting(
         'app.account_deletion_user_id',
         true
       ) IS NOT DISTINCT FROM OLD.assigned_to::text THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.assigned_to IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT owner_id
  INTO household_owner_id
  FROM public.households
  WHERE id = NEW.household_id;

  IF auth.role() IS DISTINCT FROM 'service_role'
     AND auth.uid() IS DISTINCT FROM household_owner_id THEN
    RAISE EXCEPTION 'Only the household owner can change task assignments'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.assigned_to IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.household_members AS hm
       WHERE hm.household_id = NEW.household_id
         AND hm.user_id = NEW.assigned_to
     ) THEN
    RAISE EXCEPTION 'Assigned user must be a household member'
      USING ERRCODE = '23503';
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
    IF TG_OP <> 'UPDATE' THEN
      RAISE EXCEPTION 'Osoba wykonująca zadanie jest wymagana.';
    END IF;

    IF auth.role() IS DISTINCT FROM 'service_role'
       AND (
         OLD.completed_by IS NULL
         OR pg_catalog.pg_trigger_depth() <= 1
         OR pg_catalog.current_setting(
           'app.account_deletion_user_id',
           true
         ) IS DISTINCT FROM OLD.completed_by::text
       ) THEN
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

CREATE OR REPLACE FUNCTION public.finalize_account_deletion(p_user_id uuid)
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

  INSERT INTO public.account_deletion_operations (
    user_id,
    status,
    completed_at
  )
  VALUES (p_user_id, 'completed', clock_timestamp())
  ON CONFLICT (user_id) DO UPDATE
  SET
    status = 'completed',
    completed_at = EXCLUDED.completed_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_auth_user_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM pg_catalog.set_config(
    'app.account_deletion_user_id',
    OLD.id::text,
    true
  );

  PERFORM public.finalize_account_deletion(OLD.id);

  PERFORM pg_catalog.set_config(
    'app.account_deletion_user_id',
    '',
    true
  );

  RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.finalize_account_deletion(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.handle_auth_user_deletion()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS on_auth_user_deleting ON auth.users;
CREATE TRIGGER on_auth_user_deleting
BEFORE DELETE ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_auth_user_deletion();

COMMIT;
