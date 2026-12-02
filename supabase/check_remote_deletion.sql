select
  'FUNCTION' as object_type,
  n.nspname || '.' || p.proname as object_name,
  pg_get_function_identity_arguments(p.oid) || E'\n' ||
  pg_get_functiondef(p.oid) as details
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'prepare_account_deletion',
    'get_account_deletion_status',
    'finalize_account_deletion',
    'handle_auth_user_deletion',
    'transfer_household_owner_before_member_delete',
    'set_first_household_owner'
  )

union all

select
  'TRIGGER',
  n.nspname || '.' || c.relname || '.' || t.tgname,
  pg_get_triggerdef(t.oid)
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal
  and (
    (n.nspname = 'auth' and c.relname = 'users')
    or
    (n.nspname = 'public' and c.relname in (
      'household_members',
      'households',
      'tasks',
      'task_history'
    ))
  )

union all

select
  'MIGRATION',
  'supabase_migrations.schema_migrations',
  version
from supabase_migrations.schema_migrations

order by 1, 2, 3;