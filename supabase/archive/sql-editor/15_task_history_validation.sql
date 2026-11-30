create or replace function public.validate_task_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.tasks
    where id = new.task_id
      and household_id = new.household_id
  ) then
    raise exception 'Zadanie nie należy do wskazanego gospodarstwa.';
  end if;

  if not exists (
    select 1
    from public.household_members
    where household_id = new.household_id
      and user_id = new.completed_by
  ) then
    raise exception 'Osoba wykonująca zadanie nie należy do tego gospodarstwa.';
  end if;

  return new;
end;
$$;

create trigger validate_task_history_trigger
before insert or update on public.task_history
for each row
execute function public.validate_task_history();