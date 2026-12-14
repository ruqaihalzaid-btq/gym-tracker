-- Lets me (a signed-in account on the owners list) delete workouts from the website.
-- Nobody else can delete: not visitors, and not other signed-in accounts.
create policy "Only owners can delete workouts"
  on public.workouts for delete
  to authenticated
  using (
    exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );
