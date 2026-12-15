-- Medical files: upload a report (PDF or photo), the AI reads it and fills in the form.
-- The files are PRIVATE, just like medical_records: only my signed-in account
-- (on the owners list) can upload, open or delete them, and only in my own folder.

-- 1. Each medical record can point to the file it came from.
alter table public.medical_records
  add column file_path text check (length(file_path) <= 300);

-- 2. A private bucket: PDF and images only, 10 MB max per file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('medical-files', 'medical-files', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

-- 3. Files are saved as <my user id>/<file name>. These rules let only the owner
--    touch their own folder. Visitors (not signed in) get nothing.
create policy "Owner uploads own medical files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'medical-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );

create policy "Owner opens own medical files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'medical-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );

create policy "Owner deletes own medical files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'medical-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.owners where owners.user_id = (select auth.uid()))
  );
