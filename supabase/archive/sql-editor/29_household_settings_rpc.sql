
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
  v_user_id uuid;
  v_household public.households%ROWTYPE;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Brak zalogowanego użytkownika';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'Brak dostępu do gospodarstwa';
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
    RAISE EXCEPTION 'Gospodarstwo nie istnieje';
  END IF;

  IF v_household.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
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


REVOKE ALL ON FUNCTION public.update_household_settings(
  uuid, bigint, jsonb, text[]
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.update_household_settings(
  uuid, bigint, jsonb, text[]
) TO authenticated;
