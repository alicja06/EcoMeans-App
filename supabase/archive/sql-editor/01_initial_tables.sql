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