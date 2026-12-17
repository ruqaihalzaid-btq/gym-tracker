-- Everyone gets their own private account.
-- Anyone can create an account. Each signed-in person can only see, add, edit and
-- delete THEIR OWN workouts, medical records, files and training schedules.
-- Visitors who aren't signed in see nothing from the database.
-- (The owners list from 05 is no longer used for access; it is kept, unused.)

-- 1. Workouts get an owner column. The existing rows belong to the first owner (me).
alter table public.workouts
  add column user_id uuid references auth.users (id) on delete cascade default auth.uid();
update public.workouts set user_id = (select user_id from public.owners limit 1) where user_id is null;
alter table public.workouts alter column user_id set not null;
create index workouts_user_date on public.workouts (user_id, workout_date desc);

drop policy "Anyone can view workouts" on public.workouts;
drop policy "Only owners can add workouts" on public.workouts;
drop policy "Only owners can edit workouts" on public.workouts;
drop policy "Only owners can delete workouts" on public.workouts;
revoke all on public.workouts from anon;

create policy "Users manage own workouts"
  on public.workouts for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 2. Medical records and training schedules: own rows only, for every signed-in user.
drop policy "Owner manages own medical records" on public.medical_records;
create policy "Users manage own medical records"
  on public.medical_records for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy "Owner manages own training plans" on public.training_plans;
create policy "Users manage own training plans"
  on public.training_plans for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 3. Medical files: each user has their own folder in the private bucket (folder = their user id).
drop policy "Owner uploads own medical files" on storage.objects;
drop policy "Owner opens own medical files" on storage.objects;
drop policy "Owner deletes own medical files" on storage.objects;

create policy "Users upload own medical files"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'medical-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users open own medical files"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'medical-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users delete own medical files"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'medical-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
