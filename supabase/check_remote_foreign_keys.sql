select
  t.relname as table_name,
  c.conname as constraint_name,
  pg_get_constraintdef(c.oid) as definition,
  rn.nspname as referenced_schema,
  rt.relname as referenced_table
from pg_constraint c
join pg_class t on t.oid = c.conrelid
join pg_namespace n on n.oid = t.relnamespace
join pg_class rt on rt.oid = c.confrelid
join pg_namespace rn on rn.oid = rt.relnamespace
where n.nspname = 'public'
  and c.contype = 'f'
  and t.relname in (
    'households',
    'household_members',
    'household_invitations',
    'household_invite_codes',
    'profiles',
    'tasks',
    'task_history',
    'shopping_items'
  )
order by t.relname, c.conname;