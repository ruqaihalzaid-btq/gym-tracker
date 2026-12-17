-- Admin page: totals and a list of user accounts, for admins only.
-- Admins are the accounts on the owners list (from 05). Everyone else gets an error.
-- It returns counts only: no workout details, no medical records, no file contents.
-- "security definer" lets it count across all users; it checks the caller is an admin first.
create or replace function public.admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.owners where owners.user_id = (select auth.uid())) then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'totals', jsonb_build_object(
      'users',            (select count(*) from auth.users),
      'confirmed_users',  (select count(*) from auth.users where email_confirmed_at is not null),
      'new_users_7d',     (select count(*) from auth.users where created_at > now() - interval '7 days'),
      'active_users_7d',  (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days'),
      'workouts',         (select count(*) from public.workouts),
      'workouts_7d',      (select count(*) from public.workouts where created_at > now() - interval '7 days'),
      'medical_records',  (select count(*) from public.medical_records),
      'training_plans',   (select count(*) from public.training_plans),
      'photographers',    (select count(*) from public.photographers),
      'gallery_photos',   (select count(*) from public.gallery_photos),
      'files',            (select count(*) from storage.objects where bucket_id = 'medical-files'),
      'files_mb',         (select round(coalesce(sum((metadata->>'size')::bigint), 0) / 1048576.0, 2)
                             from storage.objects where bucket_id = 'medical-files')
    ),
    'users', coalesce((
      select jsonb_agg(u order by u.created_at desc)
      from (
        select
          au.email,
          au.created_at,
          au.last_sign_in_at,
          au.email_confirmed_at is not null as confirmed,
          exists (select 1 from public.owners o where o.user_id = au.id) as is_admin,
          exists (select 1 from public.photographers p where p.user_id = au.id) as is_photographer,
          (select count(*) from public.gallery_photos g where g.user_id = au.id) as gallery_photos,
          (select count(*) from public.workouts w where w.user_id = au.id) as workouts,
          (select count(*) from public.medical_records m where m.user_id = au.id) as medical_records,
          (select count(*) from public.training_plans t where t.user_id = au.id) as training_plans,
          (select count(*) from storage.objects s
             where s.bucket_id = 'medical-files' and (storage.foldername(s.name))[1] = au.id::text) as files
        from auth.users au
      ) u
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;
