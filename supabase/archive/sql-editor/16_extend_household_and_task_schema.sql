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