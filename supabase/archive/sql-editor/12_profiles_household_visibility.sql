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