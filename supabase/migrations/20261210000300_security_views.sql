-- Row-level security: authenticated + allowlisted users can READ. Nobody writes tables directly;
-- all writes go through the security-definer RPCs above. anon gets nothing.

do $$
declare t text;
begin
  foreach t in array array[
    'material_types','product_catalog','option_lists','field_defs','app_users','orders','tickets','order_lines',
    'affected_lines','shipments','resolutions','filings','filing_snapshots','ticket_notes','import_batches',
    'raw_source_rows','field_conflicts','audit_log','write_requests','app_settings','backup_runs','ai_clients','ai_previews']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;

  -- readable business + reference tables
  foreach t in array array[
    'material_types','product_catalog','option_lists','field_defs','orders','tickets','order_lines',
    'affected_lines','shipments','resolutions','filings','filing_snapshots','ticket_notes','import_batches',
    'raw_source_rows','field_conflicts','audit_log','app_settings','backup_runs']
  loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can_read()))',
                   t || '_read', t);
  end loop;
end $$;

-- Users see their own allowlist entry; the owner sees everyone.
grant select on public.app_users to authenticated;
create policy app_users_read on public.app_users for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_owner()));

-- ai_clients / ai_previews / write_requests: no client access at all (service role only).

-- ------------------------------------------------------------------ views (run with caller's RLS)
create or replace view public.filing_queue with (security_invoker = true) as
select f.id, f.ticket_uuid, f.kind, f.seq, f.review_state, f.legacy_status, f.claim_eligibility,
       f.version, f.filed_at, f.filed_by_label, f.updated_at,
       t.record_key, t.ticket_id, t.order_number, t.customer_contact, t.opened_on, t.opened_time,
       t.material, t.material_type as ticket_material_type, t.issue, t.ticket_status,
       t.fault as internal_fault, t.resolution as internal_resolution, t.limits_value, t.version as ticket_version,
       coalesce(f.product_cost, t.affected_product_cost, f.reprint_refund_value, f.discount_value, t.limits_value) as sort_value,
       public.filing_answers(f, t) as answers,
       public.filing_status(f, t) as status,
       (select count(*) from jsonb_array_elements(public.filing_answers(f, t)) x where x->>'value' is not null)::int as answered,
       to_jsonb(f) as raw
from public.filings f join public.tickets t on t.id = f.ticket_uuid;

create or replace view public.ticket_overview with (security_invoker = true) as
select t.*,
       (select string_agg(public.filing_status(f, t), ', ' order by f.seq) from public.filings f
         where f.ticket_uuid = t.id and f.kind = 'limits') as limits_status,
       (select string_agg(public.filing_status(f, t), ', ' order by f.seq) from public.filings f
         where f.ticket_uuid = t.id and f.kind = 'claim') as claim_status,
       (select count(*) from public.ticket_notes n where n.ticket_uuid = t.id)::int as note_count,
       (select count(*) from public.field_conflicts c where c.ticket_id = t.ticket_id and c.status = 'OPEN')::int as open_conflicts
from public.tickets t;

grant select on public.filing_queue, public.ticket_overview to authenticated;
revoke all on public.filing_queue, public.ticket_overview from anon;

-- ------------------------------------------------------------------ function privileges
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;   -- RLS policies call private.can_read()

grant execute on function private.can_read(), private.can_write(), private.is_owner(), private.role_of(uuid) to authenticated;

grant execute on function
  public.my_role(),
  public.filing_answers(public.filings, public.tickets),
  public.filing_status(public.filings, public.tickets),
  public.update_record(text, uuid, int, jsonb, text[], text[], text, text),
  public.bulk_update(jsonb, text, text),
  public.create_ticket(text, text, jsonb, text[], text),
  public.create_filing(uuid, public.filing_kind, text),
  public.set_filing_state(uuid, int, text, boolean, text),
  public.mark_filed(uuid, int, jsonb, boolean, text),
  public.append_note(uuid, text, text),
  public.create_subrecord(text, jsonb, jsonb, text[], text),
  public.revert_audit(bigint, boolean, text),
  public.resolve_conflict(bigint, text),
  public.set_setting(text, jsonb),
  public.set_user_access(uuid, public.app_role, boolean)
to authenticated;

grant execute on function
  public.ai_lookup_ticket(uuid, text),
  public.ai_preview_patch(uuid, text, text, jsonb, text, int, uuid, text[]),
  public.ai_commit_patch(uuid, uuid, text),
  public.ai_append_note(uuid, text, text, text),
  public.ai_list_missing_fields(uuid, text, int)
to service_role;

-- Future functions are not executable by default.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
