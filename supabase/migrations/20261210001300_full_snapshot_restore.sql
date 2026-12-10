-- Full database snapshot + restore (review item 4). Complements the Excel backup:
--  * public.full_snapshot(): every business, history and reference table, row for row, with per-table fingerprints.
--  * private.restore_snapshot(): loads a snapshot into an EMPTY project that has the same migrations, then proves
--    the result by recomputing the fingerprints. Run only by the database owner (SQL editor / psql), never from the app.
-- Not included on purpose: ai_clients (key hashes — issue new keys), ai_previews and write_requests (short-lived),
-- Supabase Auth users (re-invite; allowlist rows are restored for users that exist in the target).

create table if not exists public.snapshot_runs (
  id          uuid primary key default gen_random_uuid(),
  run_date    date not null,
  kind        text not null check (kind in ('scheduled','manual','test')),
  status      text not null check (status in ('running','succeeded','failed')),
  file_path   text,
  bytes       bigint,
  sha256      text,
  row_counts  jsonb,
  error       text,
  started_at  timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.snapshot_runs enable row level security;
alter table public.snapshot_runs force row level security;
revoke all on public.snapshot_runs from anon, authenticated;
grant select on public.snapshot_runs to authenticated;
grant select, insert, update on public.snapshot_runs to service_role;
create policy snapshot_runs_read on public.snapshot_runs for select to authenticated using ((select private.can_read()));

create or replace function private.snapshot_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['material_types','product_catalog','option_lists','field_defs','app_settings','app_users',
               'orders','tickets','order_lines','affected_lines','shipments','resolutions','filings','filing_snapshots',
               'ticket_notes','import_batches','raw_source_rows','field_conflicts','audit_log','backup_runs']
$$;

create or replace function private.table_fingerprint(p_table text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  execute format('select jsonb_build_object(''count'', count(*), ''md5'', md5(coalesce(string_agg(t::text, ''|'' order by t::text), ''''))) from public.%I t', p_table) into v;
  return v;
end $$;

create or replace function public.full_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t text; v_tables jsonb := '{}'::jsonb; v_fp jsonb := '{}'::jsonb; v_rows jsonb;
begin
  foreach t in array private.snapshot_tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x::text), ''[]''::jsonb) from public.%I x', t) into v_rows;
    v_tables := v_tables || jsonb_build_object(t, v_rows);
    v_fp := v_fp || jsonb_build_object(t, private.table_fingerprint(t));
  end loop;
  return jsonb_build_object('format', 'csrdesk-db-v1', 'taken_at', now(), 'environment', private.environment(),
    'schema_version', (select max(version) from supabase_migrations.schema_migrations),
    'fingerprints', v_fp, 'tables', v_tables);
exception when undefined_table then
  -- local test databases have no supabase_migrations schema
  return jsonb_build_object('format', 'csrdesk-db-v1', 'taken_at', now(), 'environment', private.environment(),
    'schema_version', null, 'fingerprints', v_fp, 'tables', v_tables);
end $$;
revoke all on function public.full_snapshot() from public, anon, authenticated;
grant execute on function public.full_snapshot() to service_role;

create or replace function private.restore_snapshot(p jsonb, p_confirm text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t text; v_cols text; v_report jsonb := '{}'::jsonb; v_fp jsonb; v_ok boolean := true; v_skipped int := 0;
  v_ident text[] := array['ticket_notes','raw_source_rows','field_conflicts','audit_log'];
  v_reference text[] := array['material_types','product_catalog','option_lists','field_defs','app_settings'];
begin
  if p_confirm is distinct from 'RESTORE INTO EMPTY DATABASE' then
    raise exception 'CONFIRMATION_REQUIRED: pass the confirmation phrase';
  end if;
  if p->>'format' is distinct from 'csrdesk-db-v1' then raise exception 'VALIDATION: not a CSR Desk database snapshot'; end if;
  if exists (select 1 from public.tickets) or exists (select 1 from public.audit_log) then
    raise exception 'CONFLICT: target already has tickets or history — restore only into an empty, freshly migrated project';
  end if;
  perform set_config('session_replication_role', 'replica', true);   -- bypass triggers for this transaction only

  foreach t in array private.snapshot_tables() loop
    if t = any(v_reference) then execute format('delete from public.%I', t); end if;
    select string_agg(format('%I', a.attname), ',' order by a.attnum) into v_cols
      from pg_attribute a where a.attrelid = ('public.' || t)::regclass and a.attnum > 0 and not a.attisdropped;
    if t = 'app_users' then
      insert into public.app_users select r.* from jsonb_populate_recordset(null::public.app_users, p->'tables'->'app_users') r
       where exists (select 1 from auth.users u where u.id = r.user_id);
      v_skipped := jsonb_array_length(p->'tables'->'app_users') - (select count(*) from public.app_users);
      continue;
    end if;
    if t = 'app_settings' then   -- JSON null values must stay jsonb 'null', not SQL NULL
      insert into public.app_settings(key, value, updated_at, updated_by)
      select r->>'key', r->'value', (r->>'updated_at')::timestamptz, (r->>'updated_by')::uuid from jsonb_array_elements(p->'tables'->'app_settings') r;
      continue;
    end if;
    execute format('insert into public.%1$I (%2$s) %3$s select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)',
                   t, v_cols, case when t = any(v_ident) then 'overriding system value' else '' end)
      using p->'tables'->t;
  end loop;

  foreach t in array v_ident loop
    execute format('select setval(pg_get_serial_sequence(''public.%1$I'', ''id''), greatest(coalesce((select max(id) from public.%1$I), 0), 1))', t);
  end loop;
  perform set_config('session_replication_role', 'origin', true);

  foreach t in array private.snapshot_tables() loop
    v_fp := private.table_fingerprint(t);
    v_report := v_report || jsonb_build_object(t, jsonb_build_object('restored', v_fp->'count', 'expected', p->'fingerprints'->t->'count',
                 'match', (v_fp = p->'fingerprints'->t) or t = 'app_users'));
    if t <> 'app_users' and v_fp is distinct from p->'fingerprints'->t then v_ok := false; end if;
  end loop;
  if not v_ok then raise exception 'RESTORE FAILED (rolled back): fingerprints differ: %', v_report; end if;
  return jsonb_build_object('ok', true, 'tables', v_report, 'allowlist_rows_skipped_no_auth_user', v_skipped);
end $$;
revoke all on function private.restore_snapshot(jsonb, text) from public, anon, authenticated, service_role;
