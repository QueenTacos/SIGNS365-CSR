-- Original source files can only be uploaded in a project configured as production.
grant execute on function private.environment() to authenticated;
alter policy "csr owner uploads originals" on storage.objects
  with check (bucket_id = 'source-files' and (select private.is_owner()) and (select private.environment()) = 'production');
