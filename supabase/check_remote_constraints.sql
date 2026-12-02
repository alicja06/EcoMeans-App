-- Ograniczenia i klucze obce istotne dla usuwania konta
select
  c.conrelid::regclass::text as table_name,
  c.conname as constraint_name,
  case c.contype
    when 'f' then 'FOREIGN KEY'
    when 'p' then 'PRIMARY KEY'
    when 'u' then 'UNIQUE'
    when 'c' then 'CHECK'
    else c.contype::text
  end as constraint_type,
  pg_get_constraintdef(c.oid) as definition
from pg_constraint c
join pg_namespace n on n.oid = c.connamespace
where n.nspname = 'public'
  and c.conrelid::regclass::text in (
    'public.households',
    'public.household_members',
    'public.household_invitations',
    'public.household_invite_codes',
    'public.profiles',
    'public.tasks',
    'public.task_history',
    'public.shopping_items'
  )
order by table_name, constraint_type, constraint_name;

-- Nullability kolumn związanych z autorstwem i przypisaniem
select
  table_name,
  column_name,
  is_nullable,
  data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'households' and column_name in ('owner_id', 'created_by'))
    or (table_name = 'tasks' and column_name in ('created_by', 'assigned_to'))
    or (table_name = 'task_history' and column_name = 'completed_by')
    or (table_name = 'shopping_items' and column_name = 'created_by')
    or (table_name = 'household_invitations' and column_name = 'invited_by')
    or (table_name = 'household_invite_codes' and column_name in ('created_by', 'redeemed_by'))
  )
order by table_name, column_name;