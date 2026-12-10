-- Historical import (owner only) and AI client management.
-- Commit imports are blocked until the owner records company authorization (setting import_authorized),
-- except files whose name starts with SYNTHETIC (test fixtures).

insert into public.app_settings(key, value) values ('import_authorized', 'false'::jsonb) on conflict do nothing;

create or replace function private.require_owner() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_owner() then raise exception 'FORBIDDEN: only the owner can do this'; end if;
end $$;

create or replace function public.import_begin(p_source_file text, p_mode text, p_counts jsonb, p_report jsonb default '{}')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_auth boolean;
begin
  perform private.require_owner();
  if p_mode not in ('dry_run','commit') then raise exception 'VALIDATION: mode must be dry_run or commit'; end if;
  if p_mode = 'commit' then
    select coalesce((value #>> '{}')::boolean, false) into v_auth from public.app_settings where key = 'import_authorized';
    if not coalesce(v_auth, false) and p_source_file !~* '^SYNTHETIC' then
      raise exception 'FORBIDDEN: real data import is locked until company authorization is recorded in Settings';
    end if;
  end if;
  insert into public.import_batches(source_file, mode, status, counts, report, created_by)
  values (p_source_file, p_mode, case when p_mode = 'dry_run' then 'complete' else 'running' end, p_counts, p_report, auth.uid())
  returning id into v_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'import', 'import_batch', v_id, p_source_file, p_mode, 'Import ' || p_mode, p_counts);
  return v_id;
end $$;

create or replace function private.require_commit_batch(p_batch uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_owner();
  if not exists (select 1 from public.import_batches where id = p_batch and mode = 'commit' and status = 'running') then
    raise exception 'VALIDATION: import batch is not open for commit';
  end if;
end $$;

create or replace function public.import_raw_rows(p_batch uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_commit_batch(p_batch);
  insert into public.raw_source_rows(batch_id, source_file, sheet, row_number, ticket_id, order_number, data)
  select p_batch, r->>'source_file', r->>'sheet', (r->>'row_number')::int, nullif(r->>'ticket_id',''), nullif(r->>'order_number',''), r->'data'
    from jsonb_array_elements(p_rows) r;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.import_conflicts(p_batch uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_commit_batch(p_batch);
  insert into public.field_conflicts(batch_id, ticket_id, order_number, field, selected_value, alternatives, status)
  select p_batch, nullif(r->>'ticket_id',''), nullif(r->>'order_number',''), r->>'field', r->>'selected_value', r->>'alternatives',
         coalesce(r->>'status', 'OPEN')
    from jsonb_array_elements(p_rows) r;
  get diagnostics n = row_count;
  return n;
end $$;

-- Validate field-by-field: invalid or zero values are NOT saved; they become field conflicts with the raw value kept.
create or replace function private.import_fields(p_batch uuid, p_entity text, p_id uuid, p_fields jsonb,
  p_ticket_id text, p_order text, p_label text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text; d public.field_defs; v jsonb; ok jsonb := '{}'::jsonb; bad int := 0; cur_ver int; tbl text := private.entity_table(p_entity); v_kind text;
begin
  if p_entity = 'filing' then select kind::text into v_kind from public.filings where id = p_id; end if;
  for k in select jsonb_object_keys(coalesce(p_fields, '{}'::jsonb)) loop
    select * into d from public.field_defs x where x.entity = p_entity and x.field = k;
    if not found or (p_entity = 'filing' and not (v_kind = any(d.kinds))) then
      bad := bad + 1;
      insert into public.field_conflicts(batch_id, ticket_id, order_number, field, selected_value, alternatives)
      values (p_batch, p_ticket_id, p_order, k, null, 'Unmapped import field; raw value: ' || (p_fields->>k));
      continue;
    end if;
    begin
      v := private.normalize_value(d, p_fields -> k);
    exception when others then
      bad := bad + 1;
      insert into public.field_conflicts(batch_id, ticket_id, order_number, field, selected_value, alternatives)
      values (p_batch, p_ticket_id, p_order, k, null, 'Not imported (' || regexp_replace(sqlerrm, '^[A-Z_]+: ', '') || '); raw value: ' || (p_fields->>k));
      continue;
    end;
    continue when v is null;
    if d.ftype = 'money' and (v #>> '{}')::numeric = 0 then
      insert into public.field_conflicts(batch_id, ticket_id, order_number, field, selected_value, alternatives)
      values (p_batch, p_ticket_id, p_order, k, null, 'Source shows 0.00 — confirm zero before saving');
      bad := bad + 1;
      continue;
    end if;
    ok := ok || jsonb_build_object(k, v);
  end loop;
  -- products must match material; if not, keep as conflict instead of failing the row
  if p_entity = 'filing' and ok ? 'products' then
    begin
      perform private.check_products(coalesce(ok->>'material_type',
        (select t.material_type from public.tickets t join public.filings f on f.ticket_uuid = t.id where f.id = p_id)), ok->'products');
    exception when others then
      insert into public.field_conflicts(batch_id, ticket_id, order_number, field, selected_value, alternatives)
      values (p_batch, p_ticket_id, p_order, 'products', null, 'Not imported (' || regexp_replace(sqlerrm, '^[A-Z_]+: ', '') || '); raw value: ' || (ok->>'products'));
      ok := ok - 'products'; bad := bad + 1;
    end;
  end if;
  execute format('select version from public.%I where id = $1', tbl) into cur_ver using p_id;
  perform private.apply_changes(p_entity, p_id, cur_ver, ok, '{}', '{}', 'Imported from source', auth.uid(), p_label, 'import', null);
  return jsonb_build_object('saved', (select count(*) from jsonb_object_keys(ok)), 'flagged', bad);
end $$;

-- p_records: [{ticket_id, order_number, fields{}, legacy_status, extra{}, notes[text],
--              filings:[{kind, review_state, legacy_status, filed_at, fields{}, snapshot[]}] }]
create or replace function public.import_records(p_batch uuid, p_records jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; fl jsonb; n text; v jsonb; v_id uuid; v_fid uuid; v_label text; v_tid text; v_ord text; v_key text;
  created int := 0; skipped jsonb := '[]'::jsonb; filings int := 0; flagged int := 0; v_state text; v_res jsonb;
begin
  perform private.require_commit_batch(p_batch);
  v_label := 'Import: ' || coalesce(private.actor_label(auth.uid()), 'owner');
  for r in select * from jsonb_array_elements(p_records) loop
    v_tid := nullif(trim(r->>'ticket_id'), ''); v_ord := nullif(trim(r->>'order_number'), '');
    if v_tid is not null and exists (select 1 from public.tickets where ticket_id = v_tid) then
      skipped := skipped || jsonb_build_object('ticket_id', v_tid, 'reason', 'ticket already exists — not merged');
      continue;
    end if;
    begin
      v := private.create_ticket(v_tid, v_ord, '{}'::jsonb, '{}', auth.uid(), v_label, 'import', null);
    exception when others then
      skipped := skipped || jsonb_build_object('ticket_id', v_tid, 'order_number', v_ord, 'reason', sqlerrm);
      continue;
    end;
    v_id := (v->>'id')::uuid; v_key := v->>'record_key';
    update public.tickets set source = 'Import ' || (select source_file from public.import_batches where id = p_batch),
           legacy_status = nullif(r->>'legacy_status', ''), extra = coalesce(r->'extra', '{}'::jsonb)
     where id = v_id;
    v_res := private.import_fields(p_batch, 'ticket', v_id, r->'fields', v_tid, v_ord, v_label);
    flagged := flagged + (v_res->>'flagged')::int;
    for n in select jsonb_array_elements_text(coalesce(r->'notes', '[]'::jsonb)) loop
      if nullif(trim(n), '') is not null then
        insert into public.ticket_notes(ticket_uuid, body, created_by, author_label, source)
        values (v_id, trim(n), auth.uid(), 'Imported note', 'import');
      end if;
    end loop;
    for fl in select * from jsonb_array_elements(coalesce(r->'filings', '[]'::jsonb)) loop
      v_state := coalesce(nullif(fl->>'review_state', ''), 'ACTIVE');
      if v_state not in ('ACTIVE','NEEDS REVIEW','FILED','NOT APPLICABLE') then v_state := 'NEEDS REVIEW'; end if;
      insert into public.filings(ticket_uuid, kind, seq, legacy_status, created_by, updated_by)
      values (v_id, (fl->>'kind')::public.filing_kind,
              (select coalesce(max(seq), 0) + 1 from public.filings where ticket_uuid = v_id and kind = (fl->>'kind')::public.filing_kind),
              nullif(fl->>'legacy_status', ''), auth.uid(), auth.uid())
      returning id into v_fid;
      v_res := private.import_fields(p_batch, 'filing', v_fid, fl->'fields', v_tid, v_ord, v_label);
      flagged := flagged + (v_res->>'flagged')::int;
      update public.filings set review_state = v_state,
             filed_at = case when v_state = 'FILED' then nullif(fl->>'filed_at', '')::timestamptz end,
             filed_by_label = case when v_state = 'FILED' then 'Imported filing history' end
       where id = v_fid;
      if v_state = 'FILED' and jsonb_typeof(fl->'snapshot') = 'array' then
        insert into public.filing_snapshots(filing_id, ticket_uuid, kind, answers, filed_at, filed_by_label, source)
        values (v_fid, v_id, (fl->>'kind')::public.filing_kind, fl->'snapshot',
                coalesce(nullif(fl->>'filed_at', '')::timestamptz, now()), 'Imported filing history', 'import');
      end if;
      insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
      values (auth.uid(), v_label, 'import', 'filing', v_fid, v_key, 'create', 'Imported filing',
              jsonb_build_object('kind', fl->>'kind', 'review_state', v_state, 'legacy_status', fl->>'legacy_status'));
      filings := filings + 1;
    end loop;
    created := created + 1;
  end loop;
  return jsonb_build_object('created', created, 'filings', filings, 'flagged_fields', flagged, 'skipped', skipped);
end $$;

create or replace function public.import_finish(p_batch uuid, p_status text, p_report jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_owner();
  if p_status not in ('complete','failed') then raise exception 'VALIDATION: bad status'; end if;
  update public.import_batches set status = p_status, report = coalesce(p_report, report)
   where id = p_batch and mode = 'commit' and status = 'running';
  if not found then raise exception 'VALIDATION: batch not open'; end if;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'import', 'import_batch', p_batch, 'finish', 'Import ' || p_status, p_report);
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ AI clients (owner)
create or replace function public.create_ai_client(p_name text, p_scopes text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_key text; v_id uuid; s text;
begin
  perform private.require_owner();
  if nullif(trim(p_name), '') is null then raise exception 'VALIDATION: name required'; end if;
  foreach s in array p_scopes loop
    if s not in ('read','tickets:write','filings:write') then raise exception 'VALIDATION: unknown scope %', s; end if;
  end loop;
  if not ('read' = any(p_scopes)) then p_scopes := array['read'] || p_scopes; end if;
  v_key := 'csrd_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.ai_clients(name, key_hash, scopes)
  values (trim(p_name), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), p_scopes) returning id into v_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'ai_client', v_id, trim(p_name), 'create', 'AI access key created',
          jsonb_build_object('scopes', p_scopes));
  return jsonb_build_object('id', v_id, 'name', trim(p_name), 'scopes', p_scopes, 'api_key', v_key,
                            'note', 'Copy this key now. It is not stored and cannot be shown again.');
end $$;

create or replace function public.list_ai_clients() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_owner();
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'scopes', scopes, 'active', active,
           'created_at', created_at, 'last_used_at', last_used_at) order by created_at) from public.ai_clients), '[]'::jsonb);
end $$;

create or replace function public.set_ai_client(p_id uuid, p_active boolean, p_scopes text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old public.ai_clients;
begin
  perform private.require_owner();
  select * into old from public.ai_clients where id = p_id for update;
  if not found then raise exception 'NOT_FOUND: AI client'; end if;
  update public.ai_clients set active = p_active, scopes = coalesce(p_scopes, scopes) where id = p_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'ai_client', p_id, old.name, 'update', 'AI access changed',
          jsonb_build_object('active', old.active, 'scopes', old.scopes), jsonb_build_object('active', p_active, 'scopes', coalesce(p_scopes, old.scopes)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.list_ai_previews(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_read() then raise exception 'FORBIDDEN: no access'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select p.id, c.name as client, p.entity, p.record_key, p.changes, p.before, p.evidence, p.status, p.created_at, p.committed_at
      from public.ai_previews p join public.ai_clients c on c.id = p.client_id
     order by p.created_at desc limit least(coalesce(p_limit, 100), 500)) x), '[]'::jsonb);
end $$;

-- settings: allow the import authorization flag (owner only, audited)
create or replace function public.set_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  if not private.is_owner() then raise exception 'FORBIDDEN: only the owner can change settings'; end if;
  if p_key not in ('claims_form_url','limits_form_url','backup_holidays','backup_enabled','import_authorized') then
    raise exception 'VALIDATION: unknown setting %', p_key;
  end if;
  if p_key like '%_url' and jsonb_typeof(p_value) <> 'null' and (p_value #>> '{}') !~ '^https://[^[:space:]]+$' then
    raise exception 'VALIDATION: enter a valid https link';
  end if;
  if p_key in ('backup_enabled','import_authorized') and jsonb_typeof(p_value) <> 'boolean' then
    raise exception 'VALIDATION: % must be true or false', p_key;
  end if;
  if p_key = 'backup_holidays' and (jsonb_typeof(p_value) <> 'array' or exists (
        select 1 from jsonb_array_elements_text(p_value) d where d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
    raise exception 'VALIDATION: holidays must be a list of YYYY-MM-DD dates';
  end if;
  select value into v_old from public.app_settings where key = p_key;
  insert into public.app_settings(key, value, updated_at, updated_by) values (p_key, p_value, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  insert into public.audit_log(actor, actor_label, source, entity, record_key, action, reason, before, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'setting', p_key, 'update', 'Setting changed',
          jsonb_build_object(p_key, v_old), jsonb_build_object(p_key, p_value));
  return jsonb_build_object('ok', true);
end $$;


-- Allowlist an existing Supabase Auth user (owner only).
create or replace function public.add_allowed_user(p_email text, p_role public.app_role) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  perform private.require_owner();
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'NOT_FOUND: no Supabase login with that email — invite the user in Supabase Auth first'; end if;
  insert into public.app_users(user_id, email, role) values (v_uid, lower(trim(p_email)), p_role)
  on conflict (user_id) do update set role = excluded.role, active = true;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'user', v_uid, lower(trim(p_email)), 'create', 'User allowlisted',
          jsonb_build_object('role', p_role));
  return jsonb_build_object('ok', true);
end $$;

revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema private from public, anon;
grant execute on function
  public.import_begin(text, text, jsonb, jsonb),
  public.import_raw_rows(uuid, jsonb),
  public.import_conflicts(uuid, jsonb),
  public.import_records(uuid, jsonb),
  public.import_finish(uuid, text, jsonb),
  public.create_ai_client(text, text[]),
  public.list_ai_clients(),
  public.set_ai_client(uuid, boolean, text[]),
  public.list_ai_previews(int),
  public.set_setting(text, jsonb),
  public.add_allowed_user(text, public.app_role)
to authenticated;
-- AI RPCs remain service_role only
revoke execute on function
  public.ai_lookup_ticket(uuid, text), public.ai_preview_patch(uuid, text, text, jsonb, text, int, uuid, text[]),
  public.ai_commit_patch(uuid, uuid, text), public.ai_append_note(uuid, text, text, text), public.ai_list_missing_fields(uuid, text, int)
from authenticated;
