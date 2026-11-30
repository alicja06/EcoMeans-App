-- 1. Identyfikatory zadań używane przez aplikację
alter table public.tasks
add column if not exists client_id text;

create unique index if not exists tasks_client_id_uidx
on public.tasks(client_id)
where client_id is not null;


-- 2. Identyfikatory wpisów historii
alter table public.task_history
add column if not exists client_id text;

create unique index if not exists task_history_client_id_uidx
on public.task_history(client_id)
where client_id is not null;


-- 3. Identyfikatory pozycji listy zakupów
alter table public.shopping_items
add column if not exists client_id text;

create unique index if not exists shopping_items_client_id_uidx
on public.shopping_items(client_id)
where client_id is not null;


-- 4. Zmiana typu częstotliwości z JSONB na TEXT
alter table public.tasks
alter column frequency drop default;

alter table public.tasks
alter column frequency type text
using case
  when jsonb_typeof(frequency) = 'string'
    then frequency #>> '{}'
  else 'weekly'
end;

alter table public.tasks
alter column frequency set default 'weekly';