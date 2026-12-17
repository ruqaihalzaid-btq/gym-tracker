-- Photographer accounts and a members-only photo gallery.
-- - At "Create account" a person can tick "I'm a photographer". A trigger reads that
--   choice (once, when the account is created) and adds them to the photographers list.
-- - Photographers can upload gym photos to the gallery, and edit or delete their own.
-- - Every signed-in member can see the gallery. Visitors can't.
-- - Photographers are normal members too: they keep their own private gym tracker.

-- 1. Who is a photographer.
create table public.photographers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.photographers enable row level security;
revoke all on public.photographers from anon;

create policy "See your own photographer row"
  on public.photographers for select
  to authenticated
  using (user_id = (select auth.uid()));

-- When an account is created with "I'm a photographer" ticked, add it to the list.
-- (Only at sign-up: changing account details later can't make someone a photographer.)
create function public.add_photographer_on_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.raw_user_meta_data ->> 'role' = 'photographer' then
    insert into public.photographers (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.add_photographer_on_signup() from public, anon, authenticated;

create trigger add_photographer_on_signup
  after insert on auth.users
  for each row execute function public.add_photographer_on_signup();

-- 2. The gallery: one row per photo.
create table public.gallery_photos (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  path text not null unique check (length(path) <= 300),
  caption text check (length(caption) <= 200)
);
create index gallery_photos_created on public.gallery_photos (created_at desc);
create index gallery_photos_user on public.gallery_photos (user_id);
alter table public.gallery_photos enable row level security;
revoke all on public.gallery_photos from anon;

create policy "Members see the gallery"
  on public.gallery_photos for select
  to authenticated
  using (true);
create policy "Photographers add their own photos"
  on public.gallery_photos for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.photographers p where p.user_id = (select auth.uid()))
  );
create policy "Photographers edit their own photos"
  on public.gallery_photos for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Photographers delete their own photos"
  on public.gallery_photos for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- 3. The image files: a private "gallery" bucket. Members can open; photographers
--    upload and delete only in their own folder (named after their user id).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gallery', 'gallery', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']);

create policy "Members open gallery photos"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'gallery');
create policy "Photographers upload gallery photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'gallery'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.photographers p where p.user_id = (select auth.uid()))
  );
create policy "Photographers delete their gallery photos"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'gallery' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 4. The admin page also counts photographers and gallery photos: see sql/14_admin_overview.sql (updated).
