create or replace function public.validate_task_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.household_id <> old.household_id then
      raise exception 'Nie można przenosić zadania do innego gospodarstwa.';
    end if;

    if new.created_by <> old.created_by then
      raise exception 'Nie można zmieniać autora zadania.';
    end if;
  end if;

  if new.assigned_to is not null
     and not exists (
       select 1
       from public.household_members
       where household_id = new.household_id
         and user_id = new.assigned_to
     )
  then
    raise exception 'Przypisana osoba nie należy do tego gospodarstwa.';
  end if;

  return new;
end;
$$;

create trigger validate_task_assignment_trigger
before insert or update on public.tasks
for each row
execute function public.validate_task_assignment();