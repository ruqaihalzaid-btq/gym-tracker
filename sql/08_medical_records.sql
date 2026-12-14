-- Private medical records: reports, studies and doctor consultations.
-- PRIVATE: unlike workouts, nobody else can see these. Only I (signed in, on the
-- owners list) can view, add, edit or delete, and only my own records.
create table public.medical_records (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  record_date date not null default current_date,
  kind text not null check (kind in ('Report', 'Study', 'Consultation')),
  title text not null check (length(title) between 1 and 120),
  doctor text check (length(doctor) <= 120),          -- doctor, clinic or lab
  findings text check (length(findings) <= 4000),      -- results, diagnosis, what was said
  recommendations text check (length(recommendations) <= 4000), -- advice, medicine, next steps
  follow_up_date date                                  -- next appointment, if any
);

create index medical_records_user_date on public.medical_records (user_id, record_date desc);

alter table public.medical_records enable row level security;

-- Visitors (not signed in) get no access at all.
revoke all on public.medical_records from anon;

-- One rule for everything (view, add, edit, delete): it must be my own record,
-- and my account must be on the owners list.
create policy "Owner manages own medical records"
  on public.medical_records for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  )
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );
