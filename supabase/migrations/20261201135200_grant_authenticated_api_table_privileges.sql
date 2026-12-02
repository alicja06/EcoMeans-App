BEGIN;

GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT ON TABLE
  public.household_members,
  public.households,
  public.shopping_items,
  public.task_history,
  public.tasks
TO authenticated;

GRANT SELECT, INSERT, UPDATE
ON TABLE public.profiles
TO authenticated;

GRANT SELECT, INSERT, DELETE
ON TABLE public.household_invitations
TO authenticated;

COMMIT;
