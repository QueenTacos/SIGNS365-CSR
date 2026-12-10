-- Development safeguards, round 2 (review item 4):
--  * No explicit environment = 'unconfigured' = LOCKED: no import commits, no real-data authorization, no original-file uploads.
--  * Fictional-looking IDs are not treated as proof. In development, uploaded files can NEVER be committed and original
--    files can never be uploaded; dry-run reports keep counts only (no row content). Fictional data comes only from the
--    server-side generator public.generate_synthetic_fixtures(), whose content is fixed templates built in the database.
--  * Production: commits still require the owner's recorded company authorization.

create or replace function private.environment() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select environment from private.deployment), 'unconfigured')
$$;

create or replace function public.import_begin(p_source_file text, p_mode text, p_counts jsonb, p_report jsonb default '{}')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_auth boolean; v_env text := private.environment(); v_report jsonb := p_report;
begin
  perform private.require_owner();
  if p_mode not in ('dry_run','commit') then raise exception 'VALIDATION: mode must be dry_run or commit'; end if;
  if p_mode = 'commit' then
    if v_env = 'unconfigured' then
      raise exception 'FORBIDDEN: this project has no environment configured — imports are locked';
    elsif v_env = 'development' then
      raise exception 'FORBIDDEN: files cannot be imported into the development project; use generated fictional fixtures';
    end if;
    select coalesce((value #>> '{}')::boolean, false) into v_auth from public.app_settings where key = 'import_authorized';
    if not coalesce(v_auth, false) then
      raise exception 'FORBIDDEN: real data import is locked until company authorization is recorded in Settings';
    end if;
  end if;
  if v_env <> 'production' then
    v_report := jsonb_build_object('note', 'row content not stored outside production');   -- counts only
  end if;
  insert into public.import_batches(source_file, mode, status, counts, report, created_by, environment)
  values (case when v_env = 'production' then p_source_file else '(file name not stored outside production)' end,
          p_mode, case when p_mode = 'dry_run' then 'complete' else 'running' end, p_counts, v_report, auth.uid(), v_env)
  returning id into v_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'import', 'import_batch', v_id,
          case when v_env = 'production' then p_source_file else 'import' end, p_mode, 'Import ' || p_mode || ' (' || v_env || ')', p_counts);
  return v_id;
end $$;

create or replace function public.set_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  if not private.is_owner() then raise exception 'FORBIDDEN: only the owner can change settings'; end if;
  if p_key not in ('claims_form_url','limits_form_url','backup_holidays','backup_enabled','import_authorized') then
    raise exception 'VALIDATION: unknown setting %', p_key;
  end if;
  if p_key = 'import_authorized' and p_value = 'true'::jsonb and private.environment() <> 'production' then
    raise exception 'FORBIDDEN: real data can only be authorized in a project configured as production (this one is %)', private.environment();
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

-- Server-generated fictional fixtures (development only). Content comes from fixed templates in this function,
-- never from a user file. Exercises the same import code path (raw rows, review rows, records, filings, notes).
create or replace function public.generate_synthetic_fixtures(p_count int default 10) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_batch uuid; v_base int; v_records jsonb := '[]'::jsonb; v_raw jsonb := '[]'::jsonb; v_conf jsonb := '[]'::jsonb;
        i int; v_tid text; v_ord text; v_res jsonb;
        mats text[] := array['BANNER','RIGID','ADHESIVE']; prods text[] := array['13OZ','CORO','3MIJ35C'];
begin
  perform private.require_owner();
  if private.environment() <> 'development' then
    raise exception 'FORBIDDEN: synthetic fixtures can only be generated in the development project';
  end if;
  if p_count not between 1 and 200 then raise exception 'VALIDATION: count must be 1–200'; end if;
  select greatest(coalesce(max(ticket_id::int), 909999), 909999) + 1 into v_base from public.tickets where ticket_id::int between 910000 and 999999;
  if v_base + p_count > 999999 then raise exception 'VALIDATION: fictional ID range exhausted'; end if;
  insert into public.import_batches(source_file, mode, status, counts, report, created_by, environment)
  values ('server-generated fictional fixtures', 'commit', 'running', jsonb_build_object('records', p_count), '{}', auth.uid(), 'development')
  returning id into v_batch;
  for i in 0 .. p_count - 1 loop
    v_tid := (v_base + i)::text; v_ord := '0009' || lpad((v_base + i - 900000)::text, 6, '0');
    v_records := v_records || jsonb_build_array(jsonb_build_object(
      'ticket_id', v_tid, 'order_number', v_ord, 'legacy_status', 'Closed',
      'fields', jsonb_build_object('customer_contact', 'Test Fixture ' || v_tid, 'ticket_status', 'Closed',
                                   'opened_on', (date '2026-09-01' + i)::text, 'material_type', mats[1 + i % 3],
                                   'issue', 'Fictional issue ' || i, 'affected_product_cost', (25 + i)::text),
      'notes', jsonb_build_array('Fictional fixture note for ' || v_tid),
      'filings', jsonb_build_array(jsonb_build_object('kind', 'limits', 'review_state', case when i % 4 = 0 then 'FILED' else 'ACTIVE' end,
                  'legacy_status', case when i % 4 = 0 then 'Filed in LIMITS' end,
                  'fields', jsonb_build_object('problem', 'LATE', 'products', jsonb_build_array(prods[1 + i % 3])),
                  'snapshot', jsonb_build_array(jsonb_build_object('label', 'ORDER #', 'value', v_ord))))));
    v_raw := v_raw || jsonb_build_array(jsonb_build_object('source_file', 'server-generated fictional fixtures', 'sheet', 'Master Data',
               'row_number', i + 2, 'ticket_id', v_tid, 'order_number', v_ord,
               'data', jsonb_build_object('Ticket #', v_tid, 'Original Order #', v_ord, 'Customer / Contact', 'Test Fixture ' || v_tid)));
    if i % 5 = 0 then
      v_conf := v_conf || jsonb_build_array(jsonb_build_object('ticket_id', v_tid, 'order_number', v_ord, 'field', 'issue',
                 'selected_value', 'Fictional issue ' || i, 'alternatives', 'Fictional source A | Fictional source B'));
    end if;
  end loop;
  perform public.import_raw_rows(v_batch, v_raw);
  perform public.import_conflicts(v_batch, v_conf);
  v_res := public.import_records(v_batch, v_records);
  update public.import_batches set status = 'complete', report = v_res where id = v_batch;
  return v_res || jsonb_build_object('batch', v_batch, 'first_ticket', v_base, 'last_ticket', v_base + p_count - 1);
end $$;
revoke all on function public.generate_synthetic_fixtures(int) from public, anon;
grant execute on function public.generate_synthetic_fixtures(int) to authenticated;
