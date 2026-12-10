-- Backup monitoring & recovery (review item 6) + daily database snapshot schedule.
--  * Retry slot: the Excel backup is also triggered at 4:45 PM Detroit; it only acts if no successful run exists today.
--  * Database snapshot: 4:35 PM Detroit (and 4:50 PM retry), function db-snapshot.
--  * Missed-run check at 5:15 PM Detroit: if no successful scheduled Excel backup or DB snapshot today (weekday,
--    not a holiday, backups on), a FAILED row "missed" is recorded so the app shows the red alert.
create or replace function private.trigger_function(p_name text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'csr_project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'csr_cron_secret';
  if v_url is null or v_secret is null then raise exception 'scheduler secrets missing'; end if;
  return net.http_post(url := v_url || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
end $$;
revoke all on function private.trigger_function(text) from public, anon, authenticated;

create or replace function private.check_backups_completed() returns void
language plpgsql security definer set search_path = '' as $$
declare v_day date := (now() at time zone 'America/Detroit')::date; v_dow int := extract(isodow from (now() at time zone 'America/Detroit'));
        v_hol jsonb; v_on jsonb;
begin
  select value into v_hol from public.app_settings where key = 'backup_holidays';
  select value into v_on from public.app_settings where key = 'backup_enabled';
  if v_dow > 5 or coalesce(v_hol, '[]'::jsonb) ? v_day::text or v_on = 'false'::jsonb then return; end if;
  if not exists (select 1 from public.backup_runs where run_date = v_day and kind = 'scheduled' and status = 'succeeded') then
    insert into public.backup_runs(run_date, kind, status, error, finished_at)
    values (v_day, 'scheduled', 'failed', 'MISSED: no successful 4:30 PM Excel backup recorded by 5:15 PM', now());
  end if;
  if not exists (select 1 from public.snapshot_runs where run_date = v_day and kind = 'scheduled' and status = 'succeeded') then
    insert into public.snapshot_runs(run_date, kind, status, error, finished_at)
    values (v_day, 'scheduled', 'failed', 'MISSED: no successful database snapshot recorded by 5:15 PM', now());
  end if;
end $$;
revoke all on function private.check_backups_completed() from public, anon, authenticated;

-- UTC times cover both EST (UTC-5) and EDT (UTC-4); the functions ignore the off-hour call.
select cron.schedule('csr-backup-retry-2045',   '45 20 * * 1-5', $$select private.trigger_function('daily-backup')$$);
select cron.schedule('csr-backup-retry-2145',   '45 21 * * 1-5', $$select private.trigger_function('daily-backup')$$);
select cron.schedule('csr-db-snapshot-2035',    '35 20 * * 1-5', $$select private.trigger_function('db-snapshot')$$);
select cron.schedule('csr-db-snapshot-2135',    '35 21 * * 1-5', $$select private.trigger_function('db-snapshot')$$);
select cron.schedule('csr-db-snapshot-2050',    '50 20 * * 1-5', $$select private.trigger_function('db-snapshot')$$);
select cron.schedule('csr-db-snapshot-2150',    '50 21 * * 1-5', $$select private.trigger_function('db-snapshot')$$);
select cron.schedule('csr-backup-check-2115',   '15 21 * * 1-5', $$select private.check_backups_completed() where extract(hour from now() at time zone 'America/Detroit') = 17$$);
select cron.schedule('csr-backup-check-2215',   '15 22 * * 1-5', $$select private.check_backups_completed() where extract(hour from now() at time zone 'America/Detroit') = 17$$);
