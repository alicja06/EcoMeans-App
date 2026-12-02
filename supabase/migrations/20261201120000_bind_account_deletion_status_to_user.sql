BEGIN;

DROP FUNCTION IF EXISTS public.get_account_deletion_status(uuid, text);

CREATE FUNCTION public.get_account_deletion_status(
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

REVOKE ALL ON FUNCTION public.get_account_deletion_status(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_account_deletion_status(uuid, uuid, text)
  TO service_role;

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

  SELECT owner_id
  INTO current_owner_id
  FROM public.households
  WHERE id = OLD.household_id;

  IF current_owner_id = OLD.user_id THEN
    SELECT user_id
    INTO next_owner_id
    FROM public.household_members
    WHERE household_id = OLD.household_id
      AND user_id <> OLD.user_id
    ORDER BY user_id
    LIMIT 1;

    IF next_owner_id IS NOT NULL THEN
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
    END IF;
  END IF;

  RETURN OLD;
END;
$function$;

COMMIT;
