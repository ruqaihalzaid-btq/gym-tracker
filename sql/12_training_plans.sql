-- Saved training schedules, made by the free AI from a medical report PDF.
-- PRIVATE, like medical_records: only I (signed in, on the owners list) can see,
-- add or delete my own schedules. The schedule itself is stored as JSON
-- (4 weeks -> training days -> exercises with sets, reps and kg).
create table public.training_plans (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  source text check (length(source) <= 300),                          -- which report it came from
  medical_record_id bigint references public.medical_records (id) on delete set null,
  file_path text check (length(file_path) <= 300),                    -- the PDF in the medical-files bucket
  schedule jsonb not null check (jsonb_typeof(schedule) = 'object' and pg_column_size(schedule) < 100000)
);

create index training_plans_user_created on public.training_plans (user_id, created_at desc);
create index training_plans_record on public.training_plans (medical_record_id);

alter table public.training_plans enable row level security;
revoke all on public.training_plans from anon;

create policy "Owner manages own training plans"
  on public.training_plans for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  )
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );
