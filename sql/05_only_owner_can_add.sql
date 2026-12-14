-- Only I can add workouts. Everyone can still VIEW them.
--
-- 1. A small list of the accounts that may add workouts (just mine).
--    Nobody can read or change this list from the website: it has no rules (policies).
create table public.owners (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.owners enable row level security;

-- 2. Remove the old rule that let anyone add workouts.
drop policy "Anyone can add workouts" on public.workouts;

-- 3. New rule: only a signed-in account on the owners list can add workouts.
create policy "Only owners can add workouts"
  on public.workouts for insert
  to authenticated
  with check (
    exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );

-- My account is added to public.owners separately (from Supabase or by Claude),
-- after I created it under Authentication → Users.

-- 4. The rule in step 3 looks inside public.owners, so a signed-in account must be
--    able to see its OWN row there (and only that row). Without this, even I was blocked.
create policy "See your own owner row"
  on public.owners for select
  to authenticated
  using (user_id = (select auth.uid()));
