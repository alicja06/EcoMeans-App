select
  (select count(*)
   from public.households
   where owner_id is null) as households_without_owner,

  (select count(*)
   from public.households h
   where h.owner_id is not null
     and not exists (
       select 1
       from public.household_members hm
       where hm.household_id = h.id
         and hm.user_id = h.owner_id
     )) as households_with_invalid_owner,

  (select count(*)
   from public.household_members hm
   join public.households h
     on h.id = hm.household_id
   where hm.role = 'owner'
     and hm.user_id is distinct from h.owner_id
  ) as inconsistent_owner_roles,

  (select count(*)
   from (
     select household_id
     from public.household_members
     where role = 'owner'
     group by household_id
     having count(*) > 1
   ) x) as households_with_multiple_owners;