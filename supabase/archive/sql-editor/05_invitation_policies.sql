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