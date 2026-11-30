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