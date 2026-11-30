create or replace function public.create_household_invitation(
  invitation_email text default null,
  invitation_role text default 'member'
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid;
  current_household_id uuid;
  invitation_token text;
begin
  current_user_id := auth.uid();

  if current_user_id is null then
    raise exception 'Musisz być zalogowany.';
  end if;

  if invitation_role not in ('admin', 'member') then
    raise exception 'Nieprawidłowa rola zaproszenia.';
  end if;

  -- Pobranie gospodarstwa, w którym użytkownik jest właścicielem lub administratorem
  select household_id
  into current_household_id
  from public.household_members
  where user_id = current_user_id
    and role in ('owner', 'admin')
  limit 1;

  if current_household_id is null then
    raise exception 'Nie masz uprawnień do zapraszania domowników.';
  end if;

  -- Generowanie losowego tokenu
  invitation_token := encode(extensions.gen_random_bytes(32), 'hex');

  -- Zapis skrótu tokenu
  insert into public.household_invitations (
    household_id,
    invited_by,
    email,
    token_hash,
    role
  )
  values (
    current_household_id,
    current_user_id,
    nullif(lower(trim(invitation_email)), ''),
    encode(extensions.digest(invitation_token, 'sha256'), 'hex'),
    invitation_role
  );

  return invitation_token;
end;
$$;

revoke all on function public.create_household_invitation(text, text) from public;
grant execute on function public.create_household_invitation(text, text) to authenticated;