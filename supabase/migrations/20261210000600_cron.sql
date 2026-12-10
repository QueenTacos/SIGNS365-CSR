-- Weekday backup trigger (Supabase only). Requires two Vault secrets created outside source control:
--   csr_project_url  = https://<ref>.supabase.co
--   csr_cron_secret  = random value generated in SQL (verified by public.verify_cron_secret)
-- Runs at 20:30 and 21:30 UTC Mon–Fri; the function itself only acts when it is 4:30 PM in Detroit
-- (so it is correct in both EST and EDT) and records each run in backup_runs.
create extension if not exists pg_cron;
create extension if not exists pg_net schema extensions;  -- (dev project: installed in public before this fix; see docs/SECURITY.md)

create or replace function private.trigger_daily_backup() returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'csr_project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'csr_cron_secret';
  if v_url is null or v_secret is null then
    insert into public.backup_runs(run_date, kind, status, error, finished_at)
    values ((now() at time zone 'America/Detroit')::date, 'scheduled', 'failed', 'Backup scheduler is missing its Vault secrets', now());
    return null;
  end if;
  return net.http_post(
    url := v_url || '/functions/v1/daily-backup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
end $$;
revoke all on function private.trigger_daily_backup() from public, anon, authenticated;

select cron.schedule('csr-daily-backup-2030', '30 20 * * 1-5', $$select private.trigger_daily_backup()$$);
select cron.schedule('csr-daily-backup-2130', '30 21 * * 1-5', $$select private.trigger_daily_backup()$$);
