-- Profile page (/profile): each person's own name, goal, body stats and photo.
-- Only the owner can see or change their profile. Photos go in a private "avatars"
-- bucket, in a folder named after the user id.

create table public.profiles (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  display_name text check (length(display_name) <= 60),
  goal text check (length(goal) <= 300),
  weight_kg numeric(5, 1) check (weight_kg between 20 and 400),
  height_cm numeric(5, 1) check (height_cm between 80 and 260),
  avatar_path text check (length(avatar_path) <= 300),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon;

create policy "Users manage own profile"
  on public.profiles for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create policy "Users open own avatar"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users upload own avatar"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Users delete own avatar"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
