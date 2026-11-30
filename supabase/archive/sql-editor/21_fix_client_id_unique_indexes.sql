-- Usunięcie dotychczasowych indeksów
drop index if exists public.tasks_client_id_uidx;
drop index if exists public.task_history_client_id_uidx;
drop index if exists public.shopping_items_client_id_uidx;

-- Unikalność identyfikatora zadania w obrębie gospodarstwa
create unique index tasks_household_client_id_uidx
on public.tasks(household_id, client_id)
where client_id is not null;

-- Unikalność wpisu historii w obrębie gospodarstwa
create unique index task_history_household_client_id_uidx
on public.task_history(household_id, client_id)
where client_id is not null;

-- Unikalność pozycji listy zakupów w obrębie gospodarstwa
create unique index shopping_items_household_client_id_uidx
on public.shopping_items(household_id, client_id)
where client_id is not null;