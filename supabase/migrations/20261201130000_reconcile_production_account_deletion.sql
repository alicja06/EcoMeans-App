BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

DO $extension$
DECLARE
  extension_schema name;
BEGIN
  SELECT namespace.nspname
  INTO extension_schema
  FROM pg_catalog.pg_extension AS installed
  JOIN pg_catalog.pg_namespace AS namespace
    ON namespace.oid = installed.extnamespace
  WHERE installed.extname = 'pgcrypto';

  IF extension_schema IS DISTINCT FROM 'extensions' THEN
    RAISE EXCEPTION
      'pgcrypto must be installed in the extensions schema for account deletion';
  END IF;
END;
$extension$;

DO $foreign_keys$
DECLARE
  foreign_key record;
  target record;
  target_relation regclass;
  target_column smallint;
  auth_user_id_column smallint;
  target_is_not_null boolean;
  kept_set_null_constraint boolean;
BEGIN
  SELECT attribute.attnum
  INTO auth_user_id_column
  FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = 'auth.users'::regclass
    AND attribute.attname = 'id'
    AND NOT attribute.attisdropped;

  IF auth_user_id_column IS NULL THEN
    RAISE EXCEPTION 'auth.users.id was not found';
  END IF;

  FOR target IN
    SELECT *
    FROM (
      VALUES
        ('households', 'created_by', 'households_created_by_auth_users_set_null_fkey'),
        ('tasks', 'created_by', 'tasks_created_by_auth_users_set_null_fkey'),
        ('shopping_items', 'created_by', 'shopping_items_created_by_auth_users_set_null_fkey'),
        ('household_invitations', 'invited_by', 'household_invitations_invited_by_auth_users_set_null_fkey'),
        ('household_invite_codes', 'created_by', 'household_invite_codes_created_by_auth_users_set_null_fkey'),
        ('task_history', 'completed_by', 'task_history_completed_by_auth_users_set_null_fkey')
    ) AS targets(table_name, column_name, constraint_name)
  LOOP
    target_relation := pg_catalog.to_regclass(
      pg_catalog.format('public.%I', target.table_name)
    );

    IF target_relation IS NULL THEN
      RAISE EXCEPTION 'Required table public.% is missing', target.table_name;
    END IF;

    SELECT attribute.attnum, attribute.attnotnull
    INTO target_column, target_is_not_null
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = target_relation
      AND attribute.attname = target.column_name
      AND NOT attribute.attisdropped;

    IF target_column IS NULL THEN
      RAISE EXCEPTION 'Required column public.%.% is missing',
        target.table_name,
        target.column_name;
    END IF;

    IF target_is_not_null THEN
      EXECUTE pg_catalog.format(
        'ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL',
        target.table_name,
        target.column_name
      );
    END IF;

    kept_set_null_constraint := false;

    FOR foreign_key IN
      SELECT
        constraint_row.conname,
        constraint_row.confdeltype,
        pg_catalog.cardinality(constraint_row.conkey) AS local_column_count,
        pg_catalog.cardinality(constraint_row.confkey) AS referenced_column_count,
        constraint_row.confkey[1] AS referenced_column
      FROM pg_catalog.pg_constraint AS constraint_row
      WHERE constraint_row.contype = 'f'
        AND constraint_row.conrelid = target_relation
        AND constraint_row.confrelid = 'auth.users'::regclass
        AND target_column = ANY (constraint_row.conkey)
    LOOP
      IF foreign_key.local_column_count <> 1
         OR foreign_key.referenced_column_count <> 1
         OR foreign_key.referenced_column <> auth_user_id_column THEN
        RAISE EXCEPTION
          'Unexpected composite or non-id FK on public.%.%',
          target.table_name,
          target.column_name;
      END IF;

      IF foreign_key.confdeltype = 'n'
         AND NOT kept_set_null_constraint THEN
        kept_set_null_constraint := true;
      ELSE
        EXECUTE pg_catalog.format(
          'ALTER TABLE public.%I DROP CONSTRAINT %I',
          target.table_name,
          foreign_key.conname
        );
      END IF;
    END LOOP;

    IF NOT kept_set_null_constraint THEN
      EXECUTE pg_catalog.format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I '
        'FOREIGN KEY (%I) REFERENCES auth.users(id) ON DELETE SET NULL',
        target.table_name,
        target.constraint_name,
        target.column_name
      );
    END IF;
  END LOOP;
END;
$foreign_keys$;

DO $preserved_foreign_keys$
DECLARE
  target record;
  target_relation regclass;
  target_column smallint;
  auth_user_id_column smallint;
  matching_constraints integer;
BEGIN
  SELECT attribute.attnum
  INTO auth_user_id_column
  FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = 'auth.users'::regclass
    AND attribute.attname = 'id'
    AND NOT attribute.attisdropped;

  FOR target IN
    SELECT *
    FROM (
      VALUES
        ('households', 'owner_id', 'n'),
        ('tasks', 'assigned_to', 'n'),
        ('household_members', 'user_id', 'c'),
        ('profiles', 'id', 'c')
    ) AS targets(table_name, column_name, delete_action)
  LOOP
    target_relation := pg_catalog.to_regclass(
      pg_catalog.format('public.%I', target.table_name)
    );

    SELECT attribute.attnum
    INTO target_column
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = target_relation
      AND attribute.attname = target.column_name
      AND NOT attribute.attisdropped;

    SELECT count(*)
    INTO matching_constraints
    FROM pg_catalog.pg_constraint AS constraint_row
    WHERE constraint_row.contype = 'f'
      AND constraint_row.conrelid = target_relation
      AND constraint_row.confrelid = 'auth.users'::regclass
      AND pg_catalog.cardinality(constraint_row.conkey) = 1
      AND pg_catalog.cardinality(constraint_row.confkey) = 1
      AND constraint_row.conkey[1] = target_column
      AND constraint_row.confkey[1] = auth_user_id_column
      AND constraint_row.confdeltype = target.delete_action;

    IF matching_constraints <> 1 THEN
      RAISE EXCEPTION
        'Expected existing ON DELETE % FK for public.%.%; found %',
        CASE target.delete_action
          WHEN 'n' THEN 'SET NULL'
          ELSE 'CASCADE'
        END,
        target.table_name,
        target.column_name,
        matching_constraints;
    END IF;
  END LOOP;
END;
$preserved_foreign_keys$;

CREATE TABLE IF NOT EXISTS public.account_deletion_operations (
  user_id uuid PRIMARY KEY,
  operation_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  secret_hash text,
  status text NOT NULL CHECK (status IN ('pending', 'completed')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);

ALTER TABLE public.account_deletion_operations
  ADD COLUMN IF NOT EXISTS secret_hash text;

ALTER TABLE public.account_deletion_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletion_operations
  FROM PUBLIC, anon, authenticated, service_role;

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
  IF pg_catalog.current_setting(
    'app.account_deletion_user_id',
    true
  ) IS NOT DISTINCT FROM OLD.user_id::text THEN
    RETURN OLD;
  END IF;

  SELECT household.owner_id
  INTO current_owner_id
  FROM public.households AS household
  WHERE household.id = OLD.household_id
  FOR UPDATE;

  IF current_owner_id IS DISTINCT FROM OLD.user_id
     AND NOT (current_owner_id IS NULL AND OLD.role = 'owner') THEN
    RETURN OLD;
  END IF;

  SELECT member.user_id
  INTO next_owner_id
  FROM public.household_members AS member
  WHERE member.household_id = OLD.household_id
    AND member.user_id <> OLD.user_id
  ORDER BY (member.role = 'admin') DESC, member.user_id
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
       FROM public.household_members AS member
       WHERE member.household_id = NEW.household_id
         AND member.user_id = NEW.assigned_to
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

  SELECT household.owner_id
  INTO household_owner_id
  FROM public.households AS household
  WHERE household.id = NEW.household_id;

  IF auth.role() IS DISTINCT FROM 'service_role'
     AND auth.uid() IS DISTINCT FROM household_owner_id THEN
    RAISE EXCEPTION 'Only the household owner can change task assignments'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.assigned_to IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.household_members AS member
       WHERE member.household_id = NEW.household_id
         AND member.user_id = NEW.assigned_to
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
    FROM public.tasks AS task
    WHERE task.id = NEW.task_id
      AND task.household_id = NEW.household_id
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
    FROM public.household_members AS member
    WHERE member.household_id = NEW.household_id
      AND member.user_id = NEW.completed_by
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
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User id is required'
      USING ERRCODE = '22004';
  END IF;

  LOCK TABLE public.household_members IN SHARE ROW EXCLUSIVE MODE;

  FOR target_household_id IN
    SELECT household.id
    FROM public.households AS household
    WHERE household.owner_id = p_user_id
       OR EXISTS (
         SELECT 1
         FROM public.household_members AS member
         WHERE member.household_id = household.id
           AND member.user_id = p_user_id
       )
    ORDER BY household.id
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM public.household_members AS member
      WHERE member.household_id = target_household_id
        AND member.user_id <> p_user_id
    )
    INTO has_other_members;

    IF has_other_members THEN
      DELETE FROM public.household_members
      WHERE household_id = target_household_id
        AND user_id = p_user_id;

      IF EXISTS (
        SELECT 1
        FROM public.households AS household
        WHERE household.id = target_household_id
          AND household.owner_id = p_user_id
      ) THEN
        next_owner_id := NULL;

        SELECT member.user_id
        INTO next_owner_id
        FROM public.household_members AS member
        WHERE member.household_id = target_household_id
          AND member.user_id <> p_user_id
        ORDER BY (member.role = 'admin') DESC, member.user_id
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

  PERFORM 1
  FROM auth.users
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.account_deletion_operations (user_id, status)
  VALUES (p_user_id, 'pending')
  ON CONFLICT (user_id) DO NOTHING;
END;
$function$;

DROP FUNCTION IF EXISTS public.prepare_account_deletion(uuid, uuid, text);

CREATE FUNCTION public.prepare_account_deletion(
  p_user_id uuid,
  p_operation_id uuid,
  p_secret text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  existing_operation public.account_deletion_operations%ROWTYPE;
  operation_secret_hash text;
  user_exists boolean;
  operation_status text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'User and operation ids are required'
      USING ERRCODE = '22004';
  END IF;

  IF p_secret IS NULL OR p_secret !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid operation credentials'
      USING ERRCODE = '22023';
  END IF;

  operation_secret_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(p_secret, 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  PERFORM 1
  FROM auth.users
  WHERE id = p_user_id
  FOR UPDATE;
  user_exists := FOUND;

  SELECT *
  INTO existing_operation
  FROM public.account_deletion_operations
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_operation.operation_id = p_operation_id
       AND existing_operation.secret_hash = operation_secret_hash THEN
      RETURN existing_operation.status;
    END IF;

    IF existing_operation.status = 'completed' THEN
      RAISE EXCEPTION 'Account deletion already completed'
        USING ERRCODE = '55000';
    END IF;

    IF existing_operation.status = 'pending'
       AND existing_operation.secret_hash IS NULL THEN
      UPDATE public.account_deletion_operations
      SET
        operation_id = p_operation_id,
        secret_hash = operation_secret_hash,
        requested_at = clock_timestamp(),
        completed_at = NULL
      WHERE user_id = p_user_id
        AND status = 'pending'
        AND secret_hash IS NULL
      RETURNING status INTO operation_status;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account deletion operation changed concurrently'
          USING ERRCODE = '55006';
      END IF;

      RETURN operation_status;
    END IF;

    RAISE EXCEPTION 'An account deletion operation is already pending'
      USING ERRCODE = '55006';
  END IF;

  IF NOT user_exists THEN
    RAISE EXCEPTION 'User not found'
      USING ERRCODE = 'P0002';
  END IF;

  BEGIN
    INSERT INTO public.account_deletion_operations (
      user_id,
      operation_id,
      secret_hash,
      status
    )
    VALUES (
      p_user_id,
      p_operation_id,
      operation_secret_hash,
      'pending'
    )
    RETURNING status INTO operation_status;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Account deletion operation conflicts with an existing operation'
        USING ERRCODE = '55006';
  END;

  RETURN operation_status;
END;
$function$;

DROP FUNCTION IF EXISTS public.get_account_deletion_status(uuid, text);

CREATE OR REPLACE FUNCTION public.get_account_deletion_status(
  p_user_id uuid,
  p_operation_id uuid,
  p_secret text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  operation_status text;
  operation_secret_hash text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL
     OR p_operation_id IS NULL
     OR p_secret IS NULL
     OR p_secret !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid operation credentials'
      USING ERRCODE = '42501';
  END IF;

  operation_secret_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(p_secret, 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  SELECT operation.status
  INTO operation_status
  FROM public.account_deletion_operations AS operation
  WHERE operation.user_id = p_user_id
    AND operation.operation_id = p_operation_id
    AND operation.secret_hash = operation_secret_hash;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid operation credentials'
      USING ERRCODE = '42501';
  END IF;

  RETURN operation_status;
END;
$function$;

DROP TRIGGER IF EXISTS set_first_household_owner_after_member_insert
  ON public.household_members;
CREATE TRIGGER set_first_household_owner_after_member_insert
AFTER INSERT ON public.household_members
FOR EACH ROW
EXECUTE FUNCTION public.set_first_household_owner();

DROP TRIGGER IF EXISTS transfer_household_owner_before_member_delete
  ON public.household_members;
CREATE TRIGGER transfer_household_owner_before_member_delete
BEFORE DELETE ON public.household_members
FOR EACH ROW
EXECUTE FUNCTION public.transfer_household_owner_before_member_delete();

DROP TRIGGER IF EXISTS validate_task_assignment_trigger ON public.tasks;
CREATE TRIGGER validate_task_assignment_trigger
BEFORE INSERT OR UPDATE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.validate_task_assignment();

DROP TRIGGER IF EXISTS guard_task_assignment_change ON public.tasks;
CREATE TRIGGER guard_task_assignment_change
BEFORE INSERT OR UPDATE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.guard_task_assignment_change();

DROP TRIGGER IF EXISTS validate_task_history_trigger ON public.task_history;
CREATE TRIGGER validate_task_history_trigger
BEFORE INSERT OR UPDATE ON public.task_history
FOR EACH ROW
EXECUTE FUNCTION public.validate_task_history();

REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid, uuid, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.get_account_deletion_status(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_account_deletion_status(uuid, uuid, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.finalize_account_deletion(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.handle_auth_user_deletion()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_first_household_owner()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.transfer_household_owner_before_member_delete()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validate_task_assignment()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_task_assignment_change()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.validate_task_history()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS on_auth_user_deleting ON auth.users;
CREATE TRIGGER on_auth_user_deleting
BEFORE DELETE ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_auth_user_deletion();

COMMIT;
