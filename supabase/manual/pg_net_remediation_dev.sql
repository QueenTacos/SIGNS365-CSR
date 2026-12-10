-- pg_net remediation — CSR Desk DEVELOPMENT project only (ndwlrlzxbrwguoehhcvn). Requires explicit owner approval.
-- Moves pg_net from schema public to schema extensions (Supabase lint 0014). pg_net cannot be moved with
-- ALTER EXTENSION ... SET SCHEMA; the supported fix is drop + recreate. Its functions stay in schema "net".
do $$
declare v_url text; v_pending int;
begin
  -- Guard 1: this must be the CSR Desk dev project.
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'csr_project_url';
  if v_url is distinct from 'https://ndwlrlzxbrwguoehhcvn.supabase.co' or to_regclass('public.tickets') is null then
    raise exception 'ABORT: not the CSR Desk development project';
  end if;
  -- Guard 2: no queued HTTP requests (would be lost).
  select count(*) into v_pending from net.http_request_queue;
  if v_pending > 0 then raise exception 'ABORT: % pending pg_net request(s); retry later', v_pending; end if;
  -- Guard 3: nothing outside the extension depends on it (only our function calls net.http_post by name).
  if exists (select 1 from pg_depend d join pg_extension e on e.oid = d.refobjid and e.extname = 'pg_net' where d.deptype = 'n') then
    raise exception 'ABORT: unexpected objects depend on pg_net';
  end if;
  -- Preserve response logs (dropping the extension drops net._http_response).
  create table if not exists private.pg_net_response_archive as select now() as archived_at, r.* from net._http_response r with no data;
  insert into private.pg_net_response_archive select now(), r.* from net._http_response r;
end $$;

drop extension pg_net;
create extension pg_net schema extensions;

-- Permissions: only the database owner (scheduler) may make outbound HTTP calls.
revoke all on all functions in schema net from public, anon, authenticated;
revoke usage on schema net from anon, authenticated;

-- Verify: extension location, permissions, archived logs, scheduler call (outside 4:30 PM it returns "skipped").
select (select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_net') as pg_net_schema,
       has_function_privilege('authenticated', 'net.http_post(text,jsonb,jsonb,jsonb,integer)', 'execute') as authenticated_can_call,
       has_function_privilege('anon', 'net.http_post(text,jsonb,jsonb,jsonb,integer)', 'execute') as anon_can_call,
       (select count(*) from private.pg_net_response_archive) as archived_responses,
       private.trigger_daily_backup() as scheduler_request_id;
