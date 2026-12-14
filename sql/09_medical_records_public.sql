-- My choice: make my medical records PUBLIC to VIEW, like my workouts.
-- Anyone with the website link (or the API) can read them.
-- Adding, editing and deleting stay mine only (the rule in 08_medical_records.sql).
--
-- To make them private again, run:
--   drop policy "Anyone can view medical records" on public.medical_records;
--   revoke select on public.medical_records from anon;
grant select on public.medical_records to anon;

create policy "Anyone can view medical records"
  on public.medical_records for select
  to anon, authenticated
  using (true);
