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