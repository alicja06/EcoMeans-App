-- Baseline schema consolidated from the state-changing SQL Editor scripts.
-- Apply only to a new database. For an existing Supabase project, verify parity
-- and record this baseline as applied before running later migrations.
-- Diagnostic scripts and superseded intermediate definitions are intentionally omitted.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Consolidated from archive/sql-editor/01_initial_tables.sql
-- 1. Profile użytkowników
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Gospodarstwa domowe
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Moje gospodarstwo',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Członkowie gospodarstw domowych
create table public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  unique (household_id, user_id),
  unique (user_id)
);

-- 4. Zaproszenia do gospodarstw domowych
create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  invited_by uuid not null references auth.users(id),
  email text,
  token_hash text unique,
  role text not null default 'member'
    check (role in ('admin', 'member')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  check (email is not null or token_hash is not null)
);

-- 5. Zadania sprzątania
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  description text,
  room_id text,
  frequency jsonb not null default '{}'::jsonb,
  next_due_date date,
  assigned_to uuid references auth.users(id) on delete set null,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. Historia wykonanych zadań
create table public.task_history (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  completed_by uuid not null references auth.users(id),
  completed_at timestamptz not null default now(),
  note text
);

-- Indeksy ułatwiające wyszukiwanie danych
create index household_members_user_id_idx
  on public.household_members(user_id);

create index household_members_household_id_idx
  on public.household_members(household_id);

create index tasks_household_id_idx
  on public.tasks(household_id);

create index tasks_assigned_to_idx
  on public.tasks(assigned_to);

create index task_history_task_id_idx
  on public.task_history(task_id);

create index task_history_household_id_idx
  on public.task_history(household_id);

-- Enable RLS on the application tables before exposing their policies.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_history ENABLE ROW LEVEL SECURITY;

-- Consolidated from archive/sql-editor/02_rls_policies.sql
-- Funkcja sprawdzająca członkostwo w gospodarstwie
create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = target_household_id
      and hm.user_id = (select auth.uid())
  );
$$;

-- Funkcja sprawdzająca rolę użytkownika w gospodarstwie
create or replace function public.has_household_role(
  target_household_id uuid,
  allowed_roles text[]
)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = target_household_id
      and hm.user_id = (select auth.uid())
      and hm.role = any(allowed_roles)
  );
$$;

-- Profile: użytkownik widzi i modyfikuje tylko swój profil
create policy "Users can view own profile"
on public.profiles
for select
to authenticated
using (id = (select auth.uid()));

create policy "Users can insert own profile"
on public.profiles
for insert
to authenticated
with check (id = (select auth.uid()));

create policy "Users can update own profile"
on public.profiles
for update
to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

-- Gospodarstwa: członkowie mogą odczytywać swoje gospodarstwo
create policy "Members can view their household"
on public.households
for select
to authenticated
using (public.is_household_member(id));

-- Członkowie: użytkownik widzi listę osób ze swojego gospodarstwa
create policy "Members can view household members"
on public.household_members
for select
to authenticated
using (public.is_household_member(household_id));

-- Zadania: dostęp tylko dla członków gospodarstwa
create policy "Members can view household tasks"
on public.tasks
for select
to authenticated
using (public.is_household_member(household_id));

create policy "Members can create household tasks"
on public.tasks
for insert
to authenticated
with check (
  public.has_household_role(household_id, array['owner', 'admin', 'member'])
  and created_by = (select auth.uid())
);

create policy "Members can update household tasks"
on public.tasks
for update
to authenticated
using (public.is_household_member(household_id))
with check (public.is_household_member(household_id));

create policy "Admins can delete household tasks"
on public.tasks
for delete
to authenticated
using (public.has_household_role(household_id, array['owner', 'admin']));

-- Historia: członkowie mogą odczytywać historię swojego gospodarstwa
create policy "Members can view household task history"
on public.task_history
for select
to authenticated
using (public.is_household_member(household_id));

create policy "Members can add household task history"
on public.task_history
for insert
to authenticated
with check (
  public.is_household_member(household_id)
  and completed_by = (select auth.uid())
);

-- Consolidated from archive/sql-editor/04_invitation_system.sql
-- Indeks do wyszukiwania aktywnych zaproszeń
create index household_invitations_household_id_idx
on public.household_invitations(household_id);

create index household_invitations_email_idx
on public.household_invitations(lower(email))
where accepted_at is null;

-- Indeks dla zadań przypisanych do użytkowników
create index tasks_household_assigned_idx
on public.tasks(household_id, assigned_to);

-- Consolidated from archive/sql-editor/05_invitation_policies.sql
-- Odczyt zaproszeń przez członków gospodarstwa
create policy "Members can view household invitations"
on public.household_invitations
for select
to authenticated
using (
  public.is_household_member(household_id)
);

-- Tworzenie zaproszeń przez właściciela lub administratora
create policy "Admins can create household invitations"
on public.household_invitations
for insert
to authenticated
with check (
  public.has_household_role(
    household_id,
    array['owner', 'admin']
  )
  and invited_by = (select auth.uid())
);

-- Anulowanie zaproszeń przez właściciela lub administratora
create policy "Admins can delete household invitations"
on public.household_invitations
for delete
to authenticated
using (
  public.has_household_role(
    household_id,
    array['owner', 'admin']
  )
);

-- Consolidated from archive/sql-editor/06_invitation_acceptance.sql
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

-- Consolidated from archive/sql-editor/07_invitation_creation.sql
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

-- Consolidated from archive/sql-editor/09_registration_trigger_update.sql
-- Zmiana funkcji wykonywanej po rejestracji
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Utworzenie wyłącznie profilu użytkownika
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(new.email, '@', 1)
    )
  );

  return new;
end;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Consolidated from archive/sql-editor/12_profiles_household_visibility.sql
create policy "Household members can view each other profiles"
on public.profiles
for select
to authenticated
using (
  exists (
    select 1
    from public.household_members my_membership
    join public.household_members other_membership
      on other_membership.household_id = my_membership.household_id
    where my_membership.user_id = (select auth.uid())
      and other_membership.user_id = profiles.id
  )
);

-- Consolidated from archive/sql-editor/14_task_assignment_validation.sql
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

-- Consolidated from archive/sql-editor/15_task_history_validation.sql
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

-- Consolidated from archive/sql-editor/16_extend_household_and_task_schema.sql
-- 1. Ustawienia gospodarstwa
alter table public.households
add column if not exists home_profile jsonb not null default '{}'::jsonb,
add column if not exists excluded_library_task_ids text[] not null default '{}';

-- 2. Ustawienia indywidualnego profilu
alter table public.profiles
add column if not exists notifications jsonb not null
  default '{"reminders":true,"dailySummary":false,"newTips":false}'::jsonb,
add column if not exists favorite_product_ids text[] not null default '{}',
add column if not exists saved_tip_ids text[] not null default '{}';

-- 3. Dane częstotliwości i harmonogramu zadań
alter table public.tasks
add column if not exists custom_days integer,
add column if not exists custom_rule jsonb,
add column if not exists last_done_date date,
add column if not exists previous_due_date date,
add column if not exists minutes integer not null default 15,
add column if not exists library_id text,
add column if not exists schedule_note text,
add column if not exists source text not null default 'user'
  check (source in ('plan', 'user'));

-- 4. Historia wykonanych zadań
alter table public.task_history
add column if not exists completed_date date,
add column if not exists task_title text,
add column if not exists room_id text;

-- 5. Wspólna lista zakupów
create table if not exists public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null
    references public.households(id) on delete cascade,
  name text not null,
  product_id text,
  bought boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shopping_items_household_id_idx
on public.shopping_items(household_id);

-- Consolidated from archive/sql-editor/17_shopping_items_rls_policies.sql
-- Włączenie RLS
alter table public.shopping_items enable row level security;

-- Odczyt listy przez członków gospodarstwa
create policy "Members can view shopping items"
on public.shopping_items
for select
to authenticated
using (
  public.is_household_member(household_id)
);

-- Dodawanie produktów przez członków gospodarstwa
create policy "Members can add shopping items"
on public.shopping_items
for insert
to authenticated
with check (
  public.is_household_member(household_id)
  and created_by = (select auth.uid())
);

-- Aktualizacja produktów przez członków gospodarstwa
create policy "Members can update shopping items"
on public.shopping_items
for update
to authenticated
using (
  public.is_household_member(household_id)
)
with check (
  public.is_household_member(household_id)
);

-- Usuwanie produktów przez członków gospodarstwa
create policy "Members can delete shopping items"
on public.shopping_items
for delete
to authenticated
using (
  public.is_household_member(household_id)
);

-- Consolidated from archive/sql-editor/18_household_and_history_rls_policies.sql
-- Cofanie wykonania zadania przez członka gospodarstwa
create policy "Members can delete task history"
on public.task_history
for delete
to authenticated
using (
  public.is_household_member(household_id)
);

-- Aktualizacja wspólnych ustawień gospodarstwa
create policy "Members can update their household"
on public.households
for update
to authenticated
using (
  public.is_household_member(id)
)
with check (
  public.is_household_member(id)
);

-- Consolidated from archive/sql-editor/19_add_client_ids_and_fix_frequency.sql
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

-- Consolidated from archive/sql-editor/21_fix_client_id_unique_indexes.sql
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

-- Consolidated from archive/sql-editor/22_tasks_soft_delete.sql
ALTER TABLE public.tasks
ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Consolidated from archive/sql-editor/25_realtime_sync_foundation.sql
-- =====================================================
-- 1. Wersjonowanie rekordów
-- =====================================================

ALTER TABLE public.households
ADD COLUMN IF NOT EXISTS row_version bigint NOT NULL DEFAULT 1;

ALTER TABLE public.tasks
ADD COLUMN IF NOT EXISTS row_version bigint NOT NULL DEFAULT 1;

ALTER TABLE public.shopping_items
ADD COLUMN IF NOT EXISTS row_version bigint NOT NULL DEFAULT 1;


-- =====================================================
-- 2. Automatyczne zwiększanie wersji
-- =====================================================

CREATE OR REPLACE FUNCTION public.increment_row_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS households_increment_version
ON public.households;

CREATE TRIGGER households_increment_version
BEFORE UPDATE ON public.households
FOR EACH ROW
EXECUTE FUNCTION public.increment_row_version();

DROP TRIGGER IF EXISTS tasks_increment_version
ON public.tasks;

CREATE TRIGGER tasks_increment_version
BEFORE UPDATE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.increment_row_version();

DROP TRIGGER IF EXISTS shopping_items_increment_version
ON public.shopping_items;

CREATE TRIGGER shopping_items_increment_version
BEFORE UPDATE ON public.shopping_items
FOR EACH ROW
EXECUTE FUNCTION public.increment_row_version();


-- =====================================================
-- 3. Sprawdzanie dostępu do kanału gospodarstwa
-- =====================================================

CREATE OR REPLACE FUNCTION public.can_access_household_realtime_topic()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (SELECT realtime.topic())
      ~ '^household:[0-9a-fA-F-]{36}$'
    THEN public.is_household_member(
      substring((SELECT realtime.topic()) FROM 11)::uuid
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION
public.can_access_household_realtime_topic()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
public.can_access_household_realtime_topic()
TO authenticated;


-- =====================================================
-- 4. Polityka prywatnego kanału
-- =====================================================

DROP POLICY IF EXISTS
"Household members can receive realtime broadcasts"
ON realtime.messages;

CREATE POLICY
"Household members can receive realtime broadcasts"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  extension = 'broadcast'
  AND (SELECT public.can_access_household_realtime_topic())
);


-- =====================================================
-- 5. Funkcja wysyłająca zdarzenia
-- =====================================================

CREATE OR REPLACE FUNCTION public.broadcast_household_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  row_data jsonb;
  target_household_id uuid;
  target_record_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    row_data := to_jsonb(OLD);
  ELSE
    row_data := to_jsonb(NEW);
  END IF;

  IF TG_TABLE_NAME = 'households' THEN
    target_household_id := (row_data ->> 'id')::uuid;
  ELSE
    target_household_id := (row_data ->> 'household_id')::uuid;
  END IF;

  target_record_id := (row_data ->> 'id')::uuid;

  PERFORM realtime.send(
    jsonb_build_object(
      'table', TG_TABLE_NAME,
      'operation', TG_OP,
      'record_id', target_record_id,
      'client_id', row_data ->> 'client_id',
      'row_version', row_data ->> 'row_version'
    ),
    'household_change',
    'household:' || target_household_id::text,
    true
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;


-- =====================================================
-- 6. Triggery Broadcast
-- =====================================================

DROP TRIGGER IF EXISTS households_broadcast_changes
ON public.households;

CREATE TRIGGER households_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.households
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();


DROP TRIGGER IF EXISTS tasks_broadcast_changes
ON public.tasks;

CREATE TRIGGER tasks_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();


DROP TRIGGER IF EXISTS task_history_broadcast_changes
ON public.task_history;

CREATE TRIGGER task_history_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.task_history
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();


DROP TRIGGER IF EXISTS shopping_items_broadcast_changes
ON public.shopping_items;

CREATE TRIGGER shopping_items_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.shopping_items
FOR EACH ROW
EXECUTE FUNCTION public.broadcast_household_change();

COMMIT;
