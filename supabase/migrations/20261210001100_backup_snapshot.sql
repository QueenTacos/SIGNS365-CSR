-- Backups read everything in ONE statement, so all sheets come from the same database snapshot.
alter table public.backup_runs add column if not exists verification jsonb;

create or replace function public.backup_snapshot() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'snapshot_at', now(),
    'fieldDefs',   coalesce((select jsonb_agg(x order by x.entity, x.sort_order) from public.field_defs x), '[]'),
    'tickets',     coalesce((select jsonb_agg(x order by x.record_key) from public.ticket_overview x), '[]'),
    'filings',     coalesce((select jsonb_agg(x order by x.record_key, x.kind, x.seq) from public.filing_queue x), '[]'),
    'notes',       coalesce((select jsonb_agg(x order by x.id) from public.ticket_notes x), '[]'),
    'orderLines',  coalesce((select jsonb_agg(x order by x.order_number, x.line_number) from public.order_lines x), '[]'),
    'shipments',   coalesce((select jsonb_agg(x order by x.created_at) from public.shipments x), '[]'),
    'resolutions', coalesce((select jsonb_agg(x order by x.created_at) from public.resolutions x), '[]'),
    'audit',       coalesce((select jsonb_agg(x order by x.id) from public.audit_log x), '[]'),
    'snapshots',   coalesce((select jsonb_agg(x order by x.filed_at) from public.filing_snapshots x), '[]'),
    'raw',         coalesce((select jsonb_agg(x order by x.id) from public.raw_source_rows x), '[]'),
    'conflicts',   coalesce((select jsonb_agg(x order by x.id) from public.field_conflicts x), '[]'),
    'batches',     coalesce((select jsonb_agg(x order by x.created_at) from public.import_batches x), '[]'),
    'backupRuns',  coalesce((select jsonb_agg(x order by x.started_at) from public.backup_runs x where x.status <> 'running'), '[]'))
$$;
revoke all on function public.backup_snapshot() from public, anon, authenticated;
grant execute on function public.backup_snapshot() to service_role;
