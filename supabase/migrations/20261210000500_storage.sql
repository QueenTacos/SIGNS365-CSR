-- Private storage (Supabase only). Backups are written by the server; originals uploaded by the owner during import.
insert into storage.buckets (id, name, public, file_size_limit)
values ('backups', 'backups', false, 52428800), ('source-files', 'source-files', false, 52428800)
on conflict (id) do update set public = false;

create policy "csr read private files" on storage.objects for select to authenticated
  using (bucket_id in ('backups', 'source-files') and (select private.can_read()));

create policy "csr owner uploads originals" on storage.objects for insert to authenticated
  with check (bucket_id = 'source-files' and (select private.is_owner()));
-- No update/delete policies: stored backups and original files cannot be altered from the app.
