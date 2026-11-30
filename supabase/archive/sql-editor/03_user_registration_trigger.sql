-- Funkcja wykonywana automatycznie po utworzeniu konta
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_household_id uuid;
begin
  -- Utworzenie profilu
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(new.email, '@', 1)
    )
  );

  -- Utworzenie gospodarstwa
  insert into public.households (name, created_by)
  values ('Moje gospodarstwo', new.id)
  returning id into new_household_id;

  -- Przypisanie użytkownika jako właściciela
  insert into public.household_members (
    household_id,
    user_id,
    role
  )
  values (
    new_household_id,
    new.id,
    'owner'
  );

  return new;
end;
$$;

-- Wywołanie funkcji po rejestracji użytkownika
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute procedure public.handle_new_user();