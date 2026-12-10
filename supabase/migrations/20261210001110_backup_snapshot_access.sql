-- Manual exports in the app use the same single-snapshot function (allowlisted readers only).
create or replace function public.backup_snapshot_for_user() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read() then raise exception 'FORBIDDEN: no access'; end if;
  return public.backup_snapshot();
end $$;
revoke all on function public.backup_snapshot_for_user() from public, anon;
grant execute on function public.backup_snapshot_for_user() to authenticated;
