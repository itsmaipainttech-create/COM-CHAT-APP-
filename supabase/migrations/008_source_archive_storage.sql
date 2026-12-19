-- Optional migration: Private Supabase Storage bucket for Super Admin Source Code ZIP archives.
-- Strictly restricted to verified Super Admins only (students, lecturers, and regular admins cannot read, upload, or delete).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'source-archives',
  'source-archives',
  false,
  209715200,
  array['application/zip', 'application/x-zip-compressed', 'application/octet-stream']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 209715200,
      allowed_mime_types = array['application/zip', 'application/x-zip-compressed', 'application/octet-stream'];

drop policy if exists "source_archives_super_admin_read" on storage.objects;
create policy "source_archives_super_admin_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'source-archives' and public.is_super_admin(auth.uid()));

drop policy if exists "source_archives_super_admin_insert" on storage.objects;
create policy "source_archives_super_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'source-archives' and public.is_super_admin(auth.uid()));

drop policy if exists "source_archives_super_admin_update" on storage.objects;
create policy "source_archives_super_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'source-archives' and public.is_super_admin(auth.uid()))
  with check (bucket_id = 'source-archives' and public.is_super_admin(auth.uid()));

drop policy if exists "source_archives_super_admin_delete" on storage.objects;
create policy "source_archives_super_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'source-archives' and public.is_super_admin(auth.uid()));
