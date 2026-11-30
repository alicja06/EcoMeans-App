-- Indeks do wyszukiwania aktywnych zaproszeń
create index household_invitations_household_id_idx
on public.household_invitations(household_id);

create index household_invitations_email_idx
on public.household_invitations(lower(email))
where accepted_at is null;

-- Indeks dla zadań przypisanych do użytkowników
create index tasks_household_assigned_idx
on public.tasks(household_id, assigned_to);