-- Run only against a local Supabase database with the project migrations applied.
-- All fixture auth users are created in a transaction and rolled back below.
BEGIN;

DO $test$
DECLARE
  household_member_owner uuid := gen_random_uuid();
  household_member_user uuid := gen_random_uuid();
  household_owner uuid := gen_random_uuid();
  household_remaining_member uuid := gen_random_uuid();
  household_last_member uuid := gen_random_uuid();
  member_household_id uuid := gen_random_uuid();
  owner_household_id uuid := gen_random_uuid();
  last_member_household_id uuid := gen_random_uuid();
  member_task_id uuid := gen_random_uuid();
  owner_task_id uuid := gen_random_uuid();
  last_member_task_id uuid := gen_random_uuid();
  member_deletion_operation_id uuid := gen_random_uuid();
  owner_deletion_operation_id uuid := gen_random_uuid();
  last_member_deletion_operation_id uuid := gen_random_uuid();
  member_deletion_secret text := repeat('a', 64);
  owner_deletion_secret text := repeat('b', 64);
  last_member_deletion_secret text := repeat('c', 64);
BEGIN
  PERFORM pg_catalog.set_config(
    'request.jwt.claim.role',
    'service_role',
    true
  );

  INSERT INTO auth.users (
    id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES
    (household_member_owner, 'authenticated', 'authenticated',
      household_member_owner::text || '@example.test', '', now(), '{}', '{}', now(), now()),
    (household_member_user, 'authenticated', 'authenticated',
      household_member_user::text || '@example.test', '', now(), '{}', '{}', now(), now()),
    (household_owner, 'authenticated', 'authenticated',
      household_owner::text || '@example.test', '', now(), '{}', '{}', now(), now()),
    (household_remaining_member, 'authenticated', 'authenticated',
      household_remaining_member::text || '@example.test', '', now(), '{}', '{}', now(), now()),
    (household_last_member, 'authenticated', 'authenticated',
      household_last_member::text || '@example.test', '', now(), '{}', '{}', now(), now());

  IF public.prepare_account_deletion(
    household_member_user,
    member_deletion_operation_id,
    member_deletion_secret
  ) <> 'pending' OR public.prepare_account_deletion(
    household_member_user,
    member_deletion_operation_id,
    member_deletion_secret
  ) <> 'pending' THEN
    RAISE EXCEPTION 'Repeated preparation did not remain pending.';
  END IF;

  IF public.get_account_deletion_status(
    household_member_user,
    member_deletion_operation_id,
    member_deletion_secret
  ) <> 'pending' THEN
    RAISE EXCEPTION 'The operation status was not bound to its credentials.';
  END IF;

  BEGIN
    PERFORM public.get_account_deletion_status(
      household_member_user,
      member_deletion_operation_id,
      repeat('b', 64)
    );
    RAISE EXCEPTION 'A wrong operation secret was accepted.';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.get_account_deletion_status(
      household_member_user,
      gen_random_uuid(),
      member_deletion_secret
    );
    RAISE EXCEPTION 'A different operation id was accepted.';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.get_account_deletion_status(
      household_remaining_member,
      member_deletion_operation_id,
      member_deletion_secret
    );
    RAISE EXCEPTION 'A different user could read the operation status.';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.prepare_account_deletion(
      household_remaining_member,
      member_deletion_operation_id,
      member_deletion_secret
    );
    RAISE EXCEPTION 'A duplicate operation id was accepted.';
  EXCEPTION
    WHEN object_in_use THEN NULL;
  END;

  INSERT INTO public.households (id, name, created_by)
  VALUES
    (member_household_id, 'Deletion member fixture', household_member_user),
    (owner_household_id, 'Deletion owner fixture', household_owner),
    (last_member_household_id, 'Deletion last-member fixture', household_last_member);

  INSERT INTO public.household_members (household_id, user_id, role)
  VALUES (member_household_id, household_member_owner, 'member');

  INSERT INTO public.household_members (household_id, user_id, role)
  VALUES (member_household_id, household_member_user, 'member');

  INSERT INTO public.household_members (household_id, user_id, role)
  VALUES (owner_household_id, household_owner, 'member');

  INSERT INTO public.household_members (household_id, user_id, role)
  VALUES (owner_household_id, household_remaining_member, 'member');

  INSERT INTO public.household_members (household_id, user_id, role)
  VALUES (last_member_household_id, household_last_member, 'member');

  INSERT INTO public.tasks (
    id, household_id, title, created_by, assigned_to
  )
  VALUES
    (member_task_id, member_household_id, 'Member-authored task',
      household_member_user, household_member_user),
    (owner_task_id, owner_household_id, 'Owner-authored task',
      household_owner, household_owner),
    (last_member_task_id, last_member_household_id, 'Last-member task',
      household_last_member, household_last_member);

  INSERT INTO public.task_history (
    task_id, household_id, completed_by
  )
  VALUES
    (member_task_id, member_household_id, household_member_user),
    (owner_task_id, owner_household_id, household_owner),
    (last_member_task_id, last_member_household_id, household_last_member);

  INSERT INTO public.shopping_items (household_id, name, created_by)
  VALUES
    (member_household_id, 'Member shopping fixture', household_member_user),
    (owner_household_id, 'Owner shopping fixture', household_owner),
    (last_member_household_id, 'Last-member shopping fixture', household_last_member);

  INSERT INTO public.household_invitations (
    household_id,
    invited_by,
    email
  )
  VALUES (
    member_household_id,
    household_member_user,
    'invited@example.test'
  );

  INSERT INTO public.household_invite_codes (
    household_id,
    created_by,
    expires_at
  )
  VALUES (
    member_household_id,
    household_member_user,
    clock_timestamp() + interval '1 day'
  );

  IF public.get_account_deletion_status(
    household_member_user,
    member_deletion_operation_id,
    member_deletion_secret
  ) <> 'pending' THEN
    RAISE EXCEPTION 'Member operation was not pending before Auth deletion.';
  END IF;

  DELETE FROM auth.users WHERE id = household_member_user;

  IF NOT EXISTS (
    SELECT 1 FROM public.households
    WHERE id = member_household_id
      AND owner_id = household_member_owner
      AND created_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.household_members
    WHERE household_id = member_household_id
      AND user_id = household_member_owner
      AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Member deletion removed data or left ownership inconsistent.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tasks
    WHERE id = member_task_id AND created_by IS NULL AND assigned_to IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.task_history
    WHERE task_id = member_task_id AND completed_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.shopping_items
    WHERE household_id = member_household_id AND created_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.household_invitations
    WHERE household_id = member_household_id AND invited_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.household_invite_codes
    WHERE household_id = member_household_id AND created_by IS NULL
  ) THEN
    RAISE EXCEPTION 'Member-owned shared data was not preserved and anonymized.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles WHERE id = household_member_user
  ) OR EXISTS (
    SELECT 1 FROM public.household_members
    WHERE user_id = household_member_user
  ) THEN
    RAISE EXCEPTION 'Deleted member profile or membership remains.';
  END IF;

  IF public.get_account_deletion_status(
    household_member_user,
    member_deletion_operation_id,
    member_deletion_secret
  ) <> 'completed' OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_operations
    WHERE user_id = household_member_user
      AND operation_id = member_deletion_operation_id
      AND secret_hash = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(member_deletion_secret, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
      AND status = 'completed'
  ) THEN
    RAISE EXCEPTION 'Member operation did not retain its credentials and complete.';
  END IF;

  BEGIN
    PERFORM public.prepare_account_deletion(
      household_member_user,
      gen_random_uuid(),
      member_deletion_secret
    );
    RAISE EXCEPTION 'A completed account deletion was prepared again.';
  EXCEPTION
    WHEN SQLSTATE '55000' THEN NULL;
  END;

  IF public.prepare_account_deletion(
    household_owner,
    owner_deletion_operation_id,
    owner_deletion_secret
  ) <> 'pending' OR public.get_account_deletion_status(
    household_owner,
    owner_deletion_operation_id,
    owner_deletion_secret
  ) <> 'pending' THEN
    RAISE EXCEPTION 'Owner operation was not pending before Auth deletion.';
  END IF;

  DELETE FROM auth.users WHERE id = household_owner;

  IF NOT EXISTS (
    SELECT 1 FROM public.households
    WHERE id = owner_household_id
      AND owner_id = household_remaining_member
      AND created_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.household_members
    WHERE household_id = owner_household_id
      AND user_id = household_remaining_member
      AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Deleting the owner did not transfer the owner id and role.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tasks
    WHERE id = owner_task_id AND created_by IS NULL AND assigned_to IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.task_history
    WHERE task_id = owner_task_id AND completed_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.shopping_items
    WHERE household_id = owner_household_id AND created_by IS NULL
  ) THEN
    RAISE EXCEPTION 'Deleting the owner removed or orphaned shared household data.';
  END IF;

  IF public.get_account_deletion_status(
    household_owner,
    owner_deletion_operation_id,
    owner_deletion_secret
  ) <> 'completed' OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_operations
    WHERE user_id = household_owner
      AND operation_id = owner_deletion_operation_id
      AND secret_hash = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(owner_deletion_secret, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
      AND status = 'completed'
  ) THEN
    RAISE EXCEPTION 'Owner operation did not retain its credentials and complete.';
  END IF;

  IF public.prepare_account_deletion(
    household_last_member,
    last_member_deletion_operation_id,
    last_member_deletion_secret
  ) <> 'pending' OR public.get_account_deletion_status(
    household_last_member,
    last_member_deletion_operation_id,
    last_member_deletion_secret
  ) <> 'pending' THEN
    RAISE EXCEPTION 'Last-member operation was not pending before Auth deletion.';
  END IF;

  DELETE FROM auth.users WHERE id = household_last_member;

  IF EXISTS (
    SELECT 1 FROM public.households WHERE id = last_member_household_id
  ) OR EXISTS (
    SELECT 1 FROM public.tasks WHERE household_id = last_member_household_id
  ) OR EXISTS (
    SELECT 1 FROM public.task_history WHERE household_id = last_member_household_id
  ) OR EXISTS (
    SELECT 1 FROM public.shopping_items WHERE household_id = last_member_household_id
  ) THEN
    RAISE EXCEPTION 'Deleting the last member left orphaned household data.';
  END IF;

  IF public.get_account_deletion_status(
    household_last_member,
    last_member_deletion_operation_id,
    last_member_deletion_secret
  ) <> 'completed' OR NOT EXISTS (
    SELECT 1 FROM public.account_deletion_operations
    WHERE user_id = household_last_member
      AND operation_id = last_member_deletion_operation_id
      AND secret_hash = pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(last_member_deletion_secret, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
      AND status = 'completed'
  ) THEN
    RAISE EXCEPTION 'Last-member operation did not retain its credentials and complete.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM auth.users
    WHERE id IN (
      household_member_user,
      household_owner,
      household_last_member
    )
  ) THEN
    RAISE EXCEPTION 'An auth user fixture was not deleted.';
  END IF;
END;
$test$;

ROLLBACK;
