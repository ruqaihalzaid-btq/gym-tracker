-- Lets me (a signed-in account on the owners list) edit workouts from the website.
-- Nobody else can edit: not visitors, and not other signed-in accounts.
create policy "Only owners can edit workouts"
  on public.workouts for update
  to authenticated
  using (
    exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  )
  with check (
    exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );
