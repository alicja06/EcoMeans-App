BEGIN;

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

  RETURN operation_status;
END;
$function$;

REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid, uuid, text)
  TO service_role;

COMMIT;
