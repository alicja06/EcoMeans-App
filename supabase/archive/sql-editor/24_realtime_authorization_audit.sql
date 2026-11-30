
SELECT
  'realtime_policies' AS section,
  policyname AS object_name,
  jsonb_build_object(
    'command', cmd,
    'roles', roles,
    'using', qual,
    'with_check', with_check
  ) AS details
FROM pg_policies
WHERE schemaname = 'realtime'
  AND tablename = 'messages'

UNION ALL

SELECT
  'validation_functions',
  p.proname,
  jsonb_build_object(
    'definition', pg_get_functiondef(p.oid)
  )
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'validate_task_assignment',
    'validate_task_history'
  )

UNION ALL

SELECT
  'foreign_keys',
  tc.table_name || '.' || tc.constraint_name,
  jsonb_build_object(
    'column', kcu.column_name,
    'references_table', ccu.table_name,
    'references_column', ccu.column_name,
    'delete_rule', rc.delete_rule,
    'update_rule', rc.update_rule
  )
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.constraint_schema = kcu.constraint_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name
  AND ccu.constraint_schema = tc.constraint_schema
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name
  AND rc.constraint_schema = tc.constraint_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.constraint_schema = 'public'
  AND tc.table_name IN (
    'tasks',
    'task_history',
    'shopping_items',
    'household_members'
  )

ORDER BY section, object_name;
