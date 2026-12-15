-- Make my medical records PRIVATE again (undoes 09_medical_records_public.sql).
-- Visitors can't read the table at all. Only my signed-in account (on the owners list)
-- can view, add, edit or delete, using the rule from 08_medical_records.sql.
drop policy "Anyone can view medical records" on public.medical_records;
revoke all on public.medical_records from anon;
