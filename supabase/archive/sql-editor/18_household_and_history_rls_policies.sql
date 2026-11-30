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