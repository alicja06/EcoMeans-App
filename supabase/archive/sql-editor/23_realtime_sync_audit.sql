
SELECT
  'columns' AS section,
  table_name AS object_name,
  jsonb_agg(
    jsonb_build_object(
      'column', column_name,
      'type', data_type,
      'nullable', is_nullable,
      'default', column_default
    )
    ORDER BY ordinal_position
  ) AS details
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles',
    'households',
    'household_members',
    'tasks',
    'task_history',
    'shopping_items',
    'household_invitations'
  )
GROUP BY table_name

UNION ALL

SELECT
  'policies',
  tablename,
  jsonb_agg(
    jsonb_build_object(
      'name', policyname,
      'command', cmd,
      'roles', roles,
      'using', qual,
      'with_check', with_check
    )
  )
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'households',
    'household_members',
    'tasks',
    'task_history',
    'shopping_items',
    'household_invitations'
  )
GROUP BY tablename

UNION ALL

SELECT
  'indexes',
  tablename,
  jsonb_agg(
    jsonb_build_object(
      'name', indexname,
      'definition', indexdef
    )
  )
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'households',
    'tasks',
    'task_history',
    'shopping_items'
  )
GROUP BY tablename

UNION ALL

SELECT
  'realtime_publication',
  pubname,
  jsonb_agg(
    jsonb_build_object(
      'schema', schemaname,
      'table', tablename
    )
  )
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
GROUP BY pubname

UNION ALL

SELECT
  'triggers',
  event_object_table,
  jsonb_agg(
    jsonb_build_object(
      'name', trigger_name,
      'event', event_manipulation,
      'timing', action_timing,
      'statement', action_statement
    )
  )
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND event_object_table IN (
    'profiles',
    'households',
    'tasks',
    'task_history',
    'shopping_items'
  )
GROUP BY event_object_table

UNION ALL

SELECT
  'functions',
  routine_name,
  jsonb_agg(
    jsonb_build_object(
      'arguments', pg_get_function_identity_arguments(
        (routine_schema || '.' || routine_name)::regproc
      ),
      'security', security_type
    )
  )
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_type = 'FUNCTION'
  AND routine_name IN (
    'is_household_member',
    'has_household_role',
    'create_household',
    'accept_household_invitation'
  )
GROUP BY routine_name

ORDER BY section, object_name;
