-- AI hardening (review items 5–7):
--  * order number is mandatory in a preview whenever the ticket already has one
--  * a preview can only be committed after an editor/owner approves it INSIDE CSR Desk (server-side record)
--  * commit returns the saved values; the gateway re-reads and compares them

alter table public.ai_previews add column if not exists approved_at timestamptz;
alter table public.ai_previews add column if not exists approved_by uuid;
alter table public.ai_previews add column if not exists approved_by_label text;

create or replace function public.ai_preview_patch(
  p_client uuid, p_ticket_id text, p_order_number text, p_field_changes jsonb, p_evidence text,
  p_expected_version int, p_filing_id uuid default null, p_overwrite_fields text[] default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.ai_clients; t public.tickets; f public.filings; v_entity text; v_id uuid; v_cur jsonb; v_ver int;
  k text; v_def public.field_defs; v_new jsonb; v_apply jsonb := '{}'::jsonb; v_before jsonb := '{}'::jsonb;
  v_skipped jsonb := '[]'::jsonb; v_conflicts jsonb := '[]'::jsonb; v_prev uuid; v_ord text := nullif(trim(p_order_number), '');
begin
  v_entity := case when p_filing_id is null then 'ticket' else 'filing' end;
  c := private.ai_client(p_client, case when v_entity = 'ticket' then 'tickets:write' else 'filings:write' end);
  if nullif(trim(p_evidence), '') is null then raise exception 'VALIDATION: evidence is required (quote the source of each value)'; end if;
  select * into t from public.tickets where ticket_id = trim(p_ticket_id);
  if not found then raise exception 'NOT_FOUND: ticket % does not exist. Create it in CSR Desk first.', p_ticket_id; end if;
  -- Mandatory order check whenever the ticket already has an order number.
  if t.order_number is not null and v_ord is null then
    raise exception 'VALIDATION: order_number is required — ticket % has an order on file. Provide the order number from your source.', t.ticket_id;
  end if;
  if t.order_number is not null and t.order_number <> v_ord then
    raise exception 'CONFLICT: order % does not match ticket % (order %). Stopped — nothing saved.', v_ord, t.ticket_id, t.order_number;
  end if;
  if v_entity = 'filing' then
    select * into f from public.filings where id = p_filing_id and ticket_uuid = t.id;
    if not found then raise exception 'NOT_FOUND: filing does not belong to ticket %', t.ticket_id; end if;
    v_id := f.id; v_cur := to_jsonb(f); v_ver := f.version;
  else
    v_id := t.id; v_cur := to_jsonb(t); v_ver := t.version;
  end if;
  if p_expected_version is distinct from v_ver then
    raise exception 'STALE_VERSION: expected version % but record is at version %. Look up the ticket again.', p_expected_version, v_ver;
  end if;

  for k in select jsonb_object_keys(coalesce(p_field_changes, '{}'::jsonb)) loop
    select * into v_def from public.field_defs d where d.entity = v_entity and d.field = k and d.editable;
    if not found then raise exception 'VALIDATION: field "%" cannot be changed by AI', k; end if;
    if v_entity = 'filing' and not (f.kind::text = any(v_def.kinds)) then
      raise exception 'VALIDATION: % is not part of the % form', k, upper(f.kind::text);
    end if;
    if v_entity = 'ticket' and k = 'order_number' and t.order_number is not null then
      raise exception 'CONFLICT: ticket already has order %; AI cannot change it', t.order_number;
    end if;
    v_new := private.normalize_value(v_def, p_field_changes -> k);
    if v_new is null then
      v_skipped := v_skipped || jsonb_build_object('field', k, 'reason', 'blank value ignored');
      continue;
    end if;
    if v_def.ftype = 'money' and (v_new #>> '{}')::numeric = 0 then
      v_skipped := v_skipped || jsonb_build_object('field', k, 'reason', 'zero amounts must be confirmed in CSR Desk');
      continue;
    end if;
    if (v_cur -> k) is not distinct from v_new then
      v_skipped := v_skipped || jsonb_build_object('field', k, 'reason', 'already this value');
      continue;
    end if;
    if not private.jnull(v_cur -> k) and not (k = any(coalesce(p_overwrite_fields, '{}'::text[]))) then
      v_conflicts := v_conflicts || jsonb_build_object('field', k, 'current', v_cur -> k, 'proposed', v_new);
      continue;
    end if;
    v_apply := v_apply || jsonb_build_object(k, v_new);
    v_before := v_before || jsonb_build_object(k, v_cur -> k);
  end loop;

  if v_entity = 'filing' then
    perform private.check_products(coalesce(nullif((v_cur || v_apply)->>'material_type', ''), t.material_type), (v_cur || v_apply) -> 'products');
  end if;

  if v_apply = '{}'::jsonb then
    return jsonb_build_object('ok', true, 'preview_id', null, 'will_change', '{}'::jsonb,
                              'conflicts', v_conflicts, 'skipped', v_skipped,
                              'message', 'Nothing to save. Conflicting known values are listed and were not changed.');
  end if;
  insert into public.ai_previews(client_id, entity, entity_id, record_key, expected_version, changes, before, evidence)
  values (c.id, v_entity, v_id, t.record_key, v_ver, v_apply, v_before, trim(p_evidence))
  returning id into v_prev;
  return jsonb_build_object('ok', true, 'preview_id', v_prev, 'ticket_id', t.ticket_id, 'entity', v_entity,
                            'will_change', jsonb_build_object('before', v_before, 'after', v_apply),
                            'conflicts', v_conflicts, 'skipped', v_skipped,
                            'expires_in_minutes', 30, 'approval_required', true,
                            'message', 'Nothing is saved yet. Ask the user to approve this preview in CSR Desk → AI Activity, then call commit_patch.');
end $$;

-- Approval happens in CSR Desk by a signed-in editor/owner; the AI cannot approve its own preview.
create or replace function public.review_ai_preview(p_preview uuid, p_approve boolean, p_confirm boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.ai_previews;
begin
  perform private.require_write();
  if not coalesce(p_confirm, false) then raise exception 'CONFIRMATION_REQUIRED: confirm your decision'; end if;
  select * into p from public.ai_previews where id = p_preview for update;
  if not found then raise exception 'NOT_FOUND: preview'; end if;
  if p.status <> 'PENDING' or p.approved_at is not null then raise exception 'CONFLICT: preview already decided (%)', p.status; end if;
  if p.expires_at < now() then
    update public.ai_previews set status = 'EXPIRED' where id = p.id;
    raise exception 'CONFLICT: preview expired — ask the assistant for a new preview';
  end if;
  if p_approve then
    update public.ai_previews set approved_at = now(), approved_by = auth.uid(),
           approved_by_label = private.actor_label(auth.uid()), expires_at = now() + interval '30 minutes'
     where id = p.id;
  else
    update public.ai_previews set status = 'REJECTED', approved_by = auth.uid(), approved_by_label = private.actor_label(auth.uid())
     where id = p.id;
  end if;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'ai_preview', p.id, p.record_key,
          case when p_approve then 'approve' else 'reject' end,
          case when p_approve then 'Approved AI preview' else 'Rejected AI preview' end, p.changes);
  return jsonb_build_object('ok', true, 'approved', p_approve);
end $$;

create or replace function public.ai_commit_patch(p_client uuid, p_preview_id uuid, p_idem text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.ai_clients; p public.ai_previews; v jsonb;
begin
  if nullif(trim(p_idem), '') is null then raise exception 'VALIDATION: idempotency_key is required'; end if;
  v := private.idem_get('ai:' || p_idem); if v is not null then return v || jsonb_build_object('duplicate', true); end if;
  select * into p from public.ai_previews where id = p_preview_id for update;
  if not found or p.client_id <> p_client then raise exception 'NOT_FOUND: preview'; end if;
  c := private.ai_client(p_client, case when p.entity = 'ticket' then 'tickets:write' else 'filings:write' end);
  if p.status <> 'PENDING' then raise exception 'CONFLICT: preview is already %', p.status; end if;
  if p.approved_at is null then
    raise exception 'FORBIDDEN: not approved — the user must approve this preview in CSR Desk → AI Activity before it can be saved';
  end if;
  if p.expires_at < now() then
    update public.ai_previews set status = 'EXPIRED' where id = p.id;
    raise exception 'CONFLICT: preview expired — create a new preview';
  end if;
  v := private.apply_changes(p.entity, p.entity_id, p.expected_version, p.changes, '{}', '{}',
                             'AI update (approved by ' || coalesce(p.approved_by_label, '?') || ') — evidence: ' || p.evidence,
                             null, 'AI: ' || c.name, 'ai', 'ai:' || p_idem);
  update public.ai_previews set status = 'COMMITTED', committed_at = now(), result = v where id = p.id;
  v := jsonb_build_object('ok', true, 'saved', v->'changed', 'record_key', p.record_key, 'entity', p.entity,
                          'version', v->'version', 'changes', v->'changes', 'record', v->'record');
  return private.idem_put('ai:' || p_idem, null, v);
end $$;

create or replace function public.list_ai_previews(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read() then raise exception 'FORBIDDEN: no access'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select p.id, c.name as client, p.entity, p.record_key, p.changes, p.before, p.evidence,
           case when p.status = 'PENDING' and p.expires_at < now() then 'EXPIRED'
                when p.status = 'PENDING' and p.approved_at is not null then 'APPROVED'
                else p.status end as status,
           p.created_at, p.expires_at, p.approved_at, p.approved_by_label, p.committed_at
      from public.ai_previews p join public.ai_clients c on c.id = p.client_id
     order by p.created_at desc limit least(coalesce(p_limit, 100), 500)) x), '[]'::jsonb);
end $$;

revoke execute on function public.review_ai_preview(uuid, boolean, boolean) from public, anon;
grant execute on function public.review_ai_preview(uuid, boolean, boolean) to authenticated;
revoke execute on function public.ai_preview_patch(uuid, text, text, jsonb, text, int, uuid, text[]), public.ai_commit_patch(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_preview_patch(uuid, text, text, jsonb, text, int, uuid, text[]), public.ai_commit_patch(uuid, uuid, text) to service_role;
