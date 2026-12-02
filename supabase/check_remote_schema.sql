select
  'TABLE' as object_type,
  table_schema || '.' || table_name as object_name,
  '' as details
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'profiles',
    'households',
    'household_members',
    'household_invitations',
    'household_invite_codes',
    'tasks',
    'task_history',
    'shopping_items',
    'account_deletion_operations'
  )

union all

select
  'COLUMN',
  table_schema || '.' || table_name,
  column_name || ' | ' || data_type ||
    ' | nullable=' || is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'profiles',
    'households',
    'household_members',
    'household_invitations',
    'household_invite_codes',
    'tasks',
    'task_history',
    'shopping_items',
    'account_deletion_operations'
  )

union all

select
  'MIGRATION_HISTORY',
  n.nspname || '.' || c.relname,
  'relation exists'
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'supabase_migrations'
  and c.relname = 'schema_migrations'

order by 1, 2, 3;