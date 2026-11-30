-- Funkcja akceptowania zaproszenia
create or replace function public.accept_household_invitation(invitation_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid;
  invitation_record record;
  new_member_id uuid;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Musisz być zalogowany, aby zaakceptować zaproszenie.';
  end if;

  -- Blokada równoczesnego zaakceptowania tego samego zaproszenia
  select *
  into invitation_record
  from public.household_invitations
  where token_hash = encode(extensions.digest(invitation_token, 'sha256'), 'hex')
    and accepted_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Zaproszenie jest nieprawidłowe lub wygasło.';
  end if;

  -- Sprawdzenie, czy użytkownik nie należy już do gospodarstwa
  if exists (
    select 1
    from public.household_members
    where user_id = current_user_id
  ) then
    raise exception 'Należysz już do gospodarstwa domowego.';
  end if;

  -- Jeżeli zaproszenie jest przypisane do e-maila,
  -- sprawdzamy zgodność z kontem użytkownika
  if invitation_record.email is not null
     and lower(invitation_record.email) <> lower(
       (select email from auth.users where id = current_user_id)
     ) then
    raise exception 'To zaproszenie jest przeznaczone dla innego adresu e-mail.';
  end if;

  -- Dodanie użytkownika do gospodarstwa
  insert into public.household_members (
    household_id,
    user_id,
    role
  )
  values (
    invitation_record.household_id,
    current_user_id,
    invitation_record.role
  )
  returning id into new_member_id;

  -- Oznaczenie zaproszenia jako wykorzystanego
  update public.household_invitations
  set accepted_at = now()
  where id = invitation_record.id;

  return invitation_record.household_id;
end;
$$;

-- Funkcja może być wywoływana tylko przez zalogowanych użytkowników
revoke all on function public.accept_household_invitation(text) from public;
grant execute on function public.accept_household_invitation(text) to authenticated;