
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
  v_user_id uuid;
  v_household public.households%ROWTYPE;
  v_saved_count integer := 0;
  v_deleted_count integer := 0;
  v_task jsonb;
  v_client_ids text[];
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF NOT public.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'HOUSEHOLD_ACCESS_DENIED';
  END IF;

  IF p_home_profile IS NULL
     OR jsonb_typeof(p_home_profile) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_HOME_PROFILE';
  END IF;

  IF p_tasks IS NULL
     OR jsonb_typeof(p_tasks) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_TASKS_ARRAY';
  END IF;

  SELECT *
  INTO v_household
  FROM public.households
  WHERE id = p_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOUSEHOLD_NOT_FOUND';
  END IF;

  IF v_household.row_version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT';
  END IF;

  SELECT COALESCE(
    array_agg(value->>'client_id'),
    ARRAY[]::text[]
  )
  INTO v_client_ids
  FROM jsonb_array_elements(p_tasks)
  WHERE value->>'client_id' IS NOT NULL;

  IF cardinality(v_client_ids) <>
     (SELECT count(*) FROM jsonb_array_elements(p_tasks)) THEN
    RAISE EXCEPTION 'INVALID_TASK_CLIENT_ID';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_client_ids) AS ids(client_id)
    GROUP BY client_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_TASK_CLIENT_ID';
  END IF;

  UPDATE public.households
  SET
    home_profile = p_home_profile,
    excluded_library_task_ids =
      COALESCE(p_excluded_library_task_ids, ARRAY[]::text[])
  WHERE id = p_household_id;

  FOR v_task IN
    SELECT value
    FROM jsonb_array_elements(p_tasks)
  LOOP
    IF v_task->>'source' IS DISTINCT FROM 'plan' THEN
      RAISE EXCEPTION 'INVALID_PLAN_TASK_SOURCE';
    END IF;

    IF NULLIF(trim(v_task->>'title'), '') IS NULL
       OR NULLIF(v_task->>'next_due_date', '') IS NULL THEN
      RAISE EXCEPTION 'INVALID_PLAN_TASK';
    END IF;

    INSERT INTO public.tasks (
      household_id,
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
      RAISE EXCEPTION 'PLAN_TASK_ID_CONFLICT';
    END IF;

    v_saved_count := v_saved_count + 1;
  END LOOP;

  UPDATE public.tasks
  SET
    deleted_at = now(),
    is_active = false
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
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.apply_household_plan(
  uuid, bigint, jsonb, text[], jsonb
) FROM anon;

GRANT EXECUTE ON FUNCTION public.apply_household_plan(
  uuid, bigint, jsonb, text[], jsonb
) TO authenticated;
