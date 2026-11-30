create or replace function public.create_household(
  household_name text default 'Moje gospodarstwo'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid;
  new_household_id uuid;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Musisz być zalogowany.';
  end if;

  -- Użytkownik może należeć tylko do jednego gospodarstwa
  if exists (
    select 1
    from public.household_members
    where user_id = current_user_id
  ) then
    raise exception 'Należysz już do gospodarstwa domowego.';
  end if;

  -- Utworzenie gospodarstwa
  insert into public.households (name, created_by)
  values (
    coalesce(nullif(trim(household_name), ''), 'Moje gospodarstwo'),
    current_user_id
  )
  returning id into new_household_id;

  -- Przypisanie właściciela
  insert into public.household_members (
    household_id,
    user_id,
    role
  )
  values (
    new_household_id,
    current_user_id,
    'owner'
  );

  return new_household_id;
end;
$$;

revoke all on function public.create_household(text) from public;
grant execute on function public.create_household(text) to authenticated;