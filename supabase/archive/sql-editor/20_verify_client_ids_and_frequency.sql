select
  table_name,
  column_name,
  data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'tasks' and column_name in ('client_id', 'frequency'))
    or
    (table_name = 'task_history' and column_name = 'client_id')
    or
    (table_name = 'shopping_items' and column_name = 'client_id')
  )
order by table_name, column_name;