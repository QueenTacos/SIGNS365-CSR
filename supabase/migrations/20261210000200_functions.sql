-- CSR Desk write API. Every change: role check -> lock -> version check -> validate -> update -> audit.
-- Errors are raised with a stable prefix the UI/AI can read:
--   VALIDATION: | STALE_VERSION: | NOT_FOUND: | FORBIDDEN: | DUPLICATE: | CONFLICT: | CONFIRMATION_REQUIRED:

-- ------------------------------------------------------------------ roles
create or replace function private.role_of(p_uid uuid) returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.app_users where user_id = p_uid and active
$$;

create or replace function private.can_read() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.role_of(auth.uid()) is not null, false)
$$;

create or replace function private.can_write() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.role_of(auth.uid()) in ('owner','editor'), false)
$$;

create or replace function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.role_of(auth.uid()) = 'owner', false)
$$;

create or replace function private.require_write() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_write() then
    raise exception 'FORBIDDEN: your account does not have edit access';
  end if;
end $$;

create or replace function private.actor_label(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(display_name, email) from public.app_users where user_id = p_uid
$$;

-- ------------------------------------------------------------------ helpers
create or replace function private.entity_table(p_entity text) returns text
language sql immutable set search_path = '' as $$
  select case p_entity
    when 'ticket' then 'tickets' when 'filing' then 'filings'
    when 'order_line' then 'order_lines' when 'shipment' then 'shipments'
    when 'resolution' then 'resolutions' when 'affected_line' then 'affected_lines' end
$$;

-- Ticket field each filing answer falls back to when the filing has no value of its own.
create or replace function private.ticket_counterpart(p_field text) returns text
language sql immutable set search_path = '' as $$
  select case p_field
    when 'material_type' then 'material_type'
    when 'product_cost' then 'affected_product_cost'
    when 'actual_shipping_cost' then 'actual_shipping_cost'
    when 'shipping_methods' then 'shipping_methods'
    when 'tracking_number' then 'original_tracking'
    when 'point_of_contact' then 'point_of_contact' end
$$;

create or replace function private.money_txt(p numeric) returns text
language sql immutable set search_path = '' as $$
  select case when p is null then null else to_char(p, 'FM9999999990.00') end
$$;

create or replace function private.jnull(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p is null or jsonb_typeof(p) = 'null'
$$;

create or replace function private.record_key_for(p_entity text, p_row jsonb) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_entity = 'ticket' then p_row->>'record_key'
    when p_entity in ('filing','resolution','affected_line') then
      (select record_key from public.tickets where id = (p_row->>'ticket_uuid')::uuid)
    when p_entity = 'shipment' and p_row->>'ticket_uuid' is not null then
      (select record_key from public.tickets where id = (p_row->>'ticket_uuid')::uuid)
    else 'ORDER ' || coalesce(p_row->>'order_number', '?') end
$$;

-- ------------------------------------------------------------------ validation
create or replace function private.normalize_value(p_def public.field_defs, p_val jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s text; arr jsonb; el jsonb; out_arr jsonb := '[]'::jsonb;
begin
  if private.jnull(p_val) then return null; end if;

  if p_def.ftype in ('list_array','products') then
    if jsonb_typeof(p_val) = 'string' then
      select coalesce(jsonb_agg(trim(x)), '[]'::jsonb) into arr
      from unnest(string_to_array(p_val #>> '{}', ';')) x where trim(x) <> '';
    elsif jsonb_typeof(p_val) = 'array' then
      arr := p_val;
    else
      raise exception 'VALIDATION: % must be a list of options', p_def.label;
    end if;
    for el in select * from jsonb_array_elements(arr) loop
      if jsonb_typeof(el) <> 'string' then
        raise exception 'VALIDATION: % options must be text', p_def.label;
      end if;
      s := trim(el #>> '{}');
      continue when s = '';
      if p_def.ftype = 'list_array' and not exists (
           select 1 from public.option_lists where list_name = p_def.list_name and value = s) then
        raise exception 'VALIDATION: "%" is not an allowed % option', s, p_def.label;
      end if;
      if not out_arr ? s then out_arr := out_arr || to_jsonb(s); end if;
    end loop;
    if jsonb_array_length(out_arr) = 0 then return null; end if;
    return out_arr;
  end if;

  if p_def.ftype = 'bool' then
    if jsonb_typeof(p_val) = 'boolean' then return p_val; end if;
    s := lower(trim(p_val #>> '{}'));
    if s in ('true','yes','y','1') then return 'true'::jsonb; end if;
    if s in ('false','no','n','0') then return 'false'::jsonb; end if;
    raise exception 'VALIDATION: % must be yes or no', p_def.label;
  end if;

  if p_def.ftype in ('money','decimal','posint') then
    if jsonb_typeof(p_val) not in ('string','number') then
      raise exception 'VALIDATION: % must be a number', p_def.label;
    end if;
  elsif jsonb_typeof(p_val) <> 'string' then
    raise exception 'VALIDATION: % must be sent as text (identifiers keep leading zeros)', p_def.label;
  end if;

  s := trim(p_val #>> '{}');
  if s = '' then return null; end if;

  case p_def.ftype
    when 'text' then
      if length(s) > 20000 then raise exception 'VALIDATION: % is too long', p_def.label; end if;
      return to_jsonb(s);
    when 'digits' then
      if s !~ '^[0-9]+$' then raise exception 'VALIDATION: % must contain digits only', p_def.label; end if;
      return to_jsonb(s);
    when 'tracking' then
      if s !~ '^[A-Za-z0-9][A-Za-z0-9 -]*$' or length(s) > 60 then
        raise exception 'VALIDATION: % must be letters/digits only', p_def.label;
      end if;
      return to_jsonb(s);
    when 'money' then
      if s !~ '^[0-9]+(\.[0-9]{1,2})?$' then
        raise exception 'VALIDATION: % must be a nonnegative dollar amount without $ or commas (max 2 decimals)', p_def.label;
      end if;
      return to_jsonb(s::numeric(12,2));
    when 'decimal' then
      if s !~ '^[0-9]+(\.[0-9]{1,3})?$' then
        raise exception 'VALIDATION: % must be a nonnegative number', p_def.label;
      end if;
      return to_jsonb(s::numeric(12,3));
    when 'posint' then
      if s !~ '^[0-9]+$' or s::numeric = 0 or s::numeric > 2000000000 then
        raise exception 'VALIDATION: % must be a positive whole number', p_def.label;
      end if;
      return to_jsonb(s::int);
    when 'date' then
      if s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'VALIDATION: % must be YYYY-MM-DD', p_def.label;
      end if;
      begin
        return to_jsonb(s::date::text);
      exception when others then
        raise exception 'VALIDATION: % is not a real date', p_def.label;
      end;
    when 'time' then
      if s !~ '^[0-9]{1,2}:[0-9]{2}(:[0-9]{2})?$' then
        raise exception 'VALIDATION: % must be HH:MM or HH:MM:SS', p_def.label;
      end if;
      begin
        return to_jsonb(s::time::text);
      exception when others then
        raise exception 'VALIDATION: % is not a real time', p_def.label;
      end;
    when 'url' then
      if s !~ '^https?://[^[:space:]]+$' then raise exception 'VALIDATION: % must be an http(s) link', p_def.label; end if;
      return to_jsonb(s);
    when 'list' then
      if not exists (select 1 from public.option_lists where list_name = p_def.list_name and value = s) then
        raise exception 'VALIDATION: "%" is not an allowed % option', s, p_def.label;
      end if;
      return to_jsonb(s);
    when 'material' then
      if not exists (select 1 from public.material_types where code = s) then
        raise exception 'VALIDATION: "%" is not an official MATERIAL', s;
      end if;
      return to_jsonb(s);
    when 'initials' then
      if s !~ '^[A-Za-z]{1,5}$' then raise exception 'VALIDATION: approver initials must be 1–5 letters'; end if;
      return to_jsonb(upper(s));
    else
      raise exception 'VALIDATION: unsupported field type %', p_def.ftype;
  end case;
end $$;

-- Products must belong to the effective MATERIAL.
create or replace function private.check_products(p_material text, p_products jsonb) returns void
language plpgsql stable security definer set search_path = '' as $$
declare p text;
begin
  if private.jnull(p_products) or jsonb_array_length(p_products) = 0 then return; end if;
  if p_material is null then
    raise exception 'VALIDATION: select MATERIAL before choosing products';
  end if;
  for p in select jsonb_array_elements_text(p_products) loop
    if not exists (select 1 from public.product_catalog where material_type = p_material and product = p) then
      raise exception 'VALIDATION: "%" is not a % product', p, p_material;
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ core update
create or replace function private.apply_changes(
  p_entity text, p_id uuid, p_expected_version int, p_changes jsonb,
  p_clear text[], p_confirm_zero text[], p_reason text,
  p_actor uuid, p_actor_label text, p_source text,
  p_idem text default null, p_reverts bigint default null, p_action text default 'update'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_table text := private.entity_table(p_entity);
  v_cur jsonb; v_def public.field_defs; v_key text; v_new jsonb;
  v_set jsonb := '{}'::jsonb; v_before jsonb := '{}'::jsonb; v_merged jsonb;
  v_kind text; v_mat text; v_cols text; v_res jsonb; v_t record;
begin
  if v_table is null then raise exception 'VALIDATION: unknown record type %', p_entity; end if;

  execute format('select to_jsonb(t) from public.%I t where id = $1 for update', v_table)
    into v_cur using p_id;
  if v_cur is null then raise exception 'NOT_FOUND: % %', p_entity, p_id; end if;

  if p_expected_version is null or (v_cur->>'version')::int <> p_expected_version then
    raise exception 'STALE_VERSION: this record changed since you opened it (now version %). Reload and try again.',
      v_cur->>'version';
  end if;
  if p_entity = 'filing' then v_kind := v_cur->>'kind'; end if;

  for v_key in select jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)) loop
    select * into v_def from public.field_defs d where d.entity = p_entity and d.field = v_key and d.editable;
    if not found then raise exception 'VALIDATION: field "%" cannot be edited', v_key; end if;
    if p_entity = 'filing' and not (v_kind = any(v_def.kinds)) then
      raise exception 'VALIDATION: % is not part of the % form', v_def.label, upper(v_kind);
    end if;
    v_new := private.normalize_value(v_def, p_changes -> v_key);
    continue when v_new is null;   -- blank input never overwrites existing data
    if v_def.ftype = 'money' and (v_new #>> '{}')::numeric = 0
       and not (v_key = any(coalesce(p_confirm_zero, '{}'::text[]))) then
      raise exception 'CONFIRMATION_REQUIRED: % is 0.00 — confirm that zero is correct', v_def.label;
    end if;
    if (v_cur -> v_key) is distinct from v_new then
      v_set := v_set || jsonb_build_object(v_key, v_new);
      v_before := v_before || jsonb_build_object(v_key, v_cur -> v_key);
    end if;
  end loop;

  -- Explicit clears only (logged).
  foreach v_key in array coalesce(p_clear, '{}'::text[]) loop
    if not exists (select 1 from public.field_defs d where d.entity = p_entity and d.field = v_key and d.editable) then
      raise exception 'VALIDATION: field "%" cannot be cleared', v_key;
    end if;
    if not private.jnull(v_cur -> v_key) and not v_set ? v_key then
      v_set := v_set || jsonb_build_object(v_key, null);
      v_before := v_before || jsonb_build_object(v_key, v_cur -> v_key);
    end if;
  end loop;

  -- Cross-field rules
  v_merged := v_cur || v_set;
  if p_entity = 'filing' then
    select * into v_t from public.tickets where id = (v_cur->>'ticket_uuid')::uuid;
    v_mat := coalesce(nullif(v_merged->>'material_type', ''), v_t.material_type);
    begin
      perform private.check_products(v_mat, v_merged -> 'products');
    exception when others then
      if v_set ? 'material_type' and not v_set ? 'products' then
        raise exception 'CONFLICT: changing MATERIAL to % makes the current PRODUCTS invalid — clear or reselect PRODUCTS in the same save', v_mat;
      end if;
      raise;
    end;
  elsif p_entity = 'ticket' and v_set ? 'material_type' then
    -- Filings that inherit the ticket material must stay consistent.
    if exists (
      select 1 from public.filings f
      where f.ticket_uuid = p_id and f.material_type is null and f.products is not null
        and exists (select 1 from unnest(f.products) p
                    where not exists (select 1 from public.product_catalog c
                                      where c.material_type = v_merged->>'material_type' and c.product = p))) then
      raise exception 'CONFLICT: a filing on this ticket uses products from the old material. Update that filing''s MATERIAL/PRODUCTS first.';
    end if;
  end if;

  if v_set = '{}'::jsonb then
    return jsonb_build_object('ok', true, 'changed', false, 'entity', p_entity, 'id', p_id,
                              'version', (v_cur->>'version')::int, 'record', v_cur);
  end if;

  select string_agg(format('%I', k), ',') into v_cols from jsonb_object_keys(v_set) k;
  execute format(
    'update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)), '
    || 'version = t.version + 1, updated_at = now(), updated_by = $2 where id = $3 returning to_jsonb(t)',
    v_table, v_cols, v_cols, v_table)
    into v_res using v_set, p_actor, p_id;

  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason,
                               before, after, idempotency_key, reverts_audit_id)
  values (p_actor, p_actor_label, p_source, p_entity, p_id, private.record_key_for(p_entity, v_res),
          p_action, coalesce(p_reason, 'Edit'), v_before, v_set, p_idem, p_reverts);

  return jsonb_build_object('ok', true, 'changed', true, 'entity', p_entity, 'id', p_id,
                            'version', (v_res->>'version')::int, 'changes', v_set, 'before', v_before,
                            'record', v_res);
end $$;

-- ------------------------------------------------------------------ idempotency
create or replace function private.idem_get(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select result from public.write_requests where idempotency_key = p_key
$$;

create or replace function private.idem_put(p_key text, p_actor uuid, p_result jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_key is not null then
    insert into public.write_requests(idempotency_key, actor, result) values (p_key, p_actor, p_result);
  end if;
  return p_result;
end $$;

-- ------------------------------------------------------------------ form answers (single source of truth)
create or replace function public.filing_answers(f public.filings, t public.tickets) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  a jsonb := '[]'::jsonb;
  v_mat text := coalesce(f.material_type, t.material_type);
  v_mat_from text := case when f.material_type is not null then 'filing' when t.material_type is not null then 'ticket' end;
  v_label text;
  v_prod text;
  v_ok boolean;
  v_methods text[] := coalesce(f.shipping_methods, t.shipping_methods);
  v_disc boolean := f.limits_resolution = 'DISCOUNT/CREDIT';
  v_issue text;
  v_appr text;
begin
  select form_label into v_label from public.material_types where code = v_mat;

  -- PRODUCTS: every choice must be in the catalog for this MATERIAL; "Other" needs a description.
  if f.products is not null and v_mat is not null then
    select bool_and(exists (select 1 from public.product_catalog c where c.material_type = v_mat and c.product = p))
      into v_ok from unnest(f.products) p;
    if v_ok and not ('Other' = any(f.products) and nullif(trim(f.custom_product), '') is null) then
      select string_agg(case when p = 'Other' then 'Other: ' || f.custom_product else p end, '; ')
        into v_prod from unnest(f.products) p;
    end if;
  end if;

  if f.kind = 'claim' then
    v_issue := case when f.claim_issue = 'Other' then
                      case when nullif(trim(f.claim_issue_other), '') is not null then 'Other: ' || f.claim_issue_other end
                    else f.claim_issue end;
    a := jsonb_build_array(
      jsonb_build_object('n',1,'label','ORDER #','entity','ticket','field','order_number','value',t.order_number,'from','ticket'),
      jsonb_build_object('n',2,'label','Line #','entity','filing','field','line_numbers','value',f.line_numbers,'from','filing'),
      jsonb_build_object('n',3,'label','MATERIAL','entity', coalesce(v_mat_from,'filing'),'field','material_type','value',v_mat,'from',v_mat_from,'options','material'),
      jsonb_build_object('n',4,'label',coalesce(v_label,'PRODUCTS'),'entity','filing','field','products','value',v_prod,'from','filing','options','products'),
      jsonb_build_object('n',5,'label','QTY','entity','filing','field','affected_qty','value',f.affected_qty::text,'from','filing'),
      jsonb_build_object('n',6,'label','COST','entity', case when f.product_cost is not null then 'filing' else 'ticket' end,
                         'field', case when f.product_cost is not null then 'product_cost' else 'affected_product_cost' end,
                         'value', private.money_txt(coalesce(f.product_cost, t.affected_product_cost)),
                         'from', case when f.product_cost is not null then 'filing' when t.affected_product_cost is not null then 'ticket' end),
      jsonb_build_object('n',7,'label','SHIPPING COST','entity', case when f.actual_shipping_cost is not null then 'filing' else 'ticket' end,
                         'field','actual_shipping_cost',
                         'value', private.money_txt(coalesce(f.actual_shipping_cost, t.actual_shipping_cost)),
                         'from', case when f.actual_shipping_cost is not null then 'filing' when t.actual_shipping_cost is not null then 'ticket' end),
      jsonb_build_object('n',8,'label','ISSUE','entity','filing','field','claim_issue','value',v_issue,'from','filing','options','claim_issue'),
      jsonb_build_object('n',9,'label','SHIPPING METHOD','entity', case when f.shipping_methods is not null then 'filing' else 'ticket' end,
                         'field','shipping_methods','value', array_to_string(v_methods, '; '),
                         'from', case when f.shipping_methods is not null then 'filing' when t.shipping_methods is not null then 'ticket' end,
                         'options','shipping_method'),
      jsonb_build_object('n',10,'label','TRACKING NUMBER','entity', case when f.tracking_number is not null then 'filing' else 'ticket' end,
                         'field', case when f.tracking_number is not null then 'tracking_number' else 'original_tracking' end,
                         'value', coalesce(f.tracking_number, t.original_tracking),
                         'from', case when f.tracking_number is not null then 'filing' when t.original_tracking is not null then 'ticket' end)
    );
  else
    v_appr := case when f.approval = 'ME' then 'ME'
                   when f.approval = 'Other' and f.approval_initials is not null then 'Other: ' || f.approval_initials end;
    a := jsonb_build_array(
      jsonb_build_object('n',1,'label','ORDER #','entity','ticket','field','order_number','value',t.order_number,'from','ticket'),
      jsonb_build_object('n',2,'label','POINT OF CONTACT','entity', case when f.point_of_contact is not null then 'filing' else 'ticket' end,
                         'field','point_of_contact','value',coalesce(f.point_of_contact, t.point_of_contact),
                         'from', case when f.point_of_contact is not null then 'filing' when t.point_of_contact is not null then 'ticket' end,
                         'options','point_of_contact'),
      jsonb_build_object('n',3,'label','RESOLUTION','entity','filing','field','limits_resolution','value',f.limits_resolution,'from','filing','options','limits_resolution'),
      case when v_disc then
        jsonb_build_object('n',4,'label','DISCOUNT VALUE','entity','filing','field','discount_value','value',private.money_txt(f.discount_value),'from','filing')
      else
        jsonb_build_object('n',4,'label','REPRINT / REFUND VALUE','entity','filing','field','reprint_refund_value','value',private.money_txt(f.reprint_refund_value),'from','filing')
      end,
      case when v_disc then
        jsonb_build_object('n',5,'label','TOTAL ORDER VALUE','entity','filing','field','total_order_value','value',private.money_txt(f.total_order_value),'from','filing')
      else
        jsonb_build_object('n',5,'label','SHIPPING COST','entity','filing','field','limits_shipping_cost','value',private.money_txt(f.limits_shipping_cost),'from','filing')
      end,
      jsonb_build_object('n',6,'label','MATERIAL','entity', coalesce(v_mat_from,'filing'),'field','material_type','value',v_mat,'from',v_mat_from,'options','material'),
      jsonb_build_object('n',7,'label',coalesce(v_label,'PRODUCTS'),'entity','filing','field','products','value',v_prod,'from','filing','options','products'),
      jsonb_build_object('n',8,'label','PROBLEM','entity','filing','field','problem','value',f.problem,'from','filing','options','limits_problem'),
      jsonb_build_object('n',9,'label','FAULT','entity','filing','field','fault','value',f.fault,'from','filing','options','limits_fault'),
      jsonb_build_object('n',10,'label','APPROVAL','entity','filing','field','approval','value',v_appr,'from','filing','options','approval')
    );
  end if;
  return a;
end $$;

-- Fields that feed form answers (used to decide whether an open conflict blocks filing).
create or replace function private.answer_source_fields() returns text[]
language sql immutable set search_path = '' as $$
  select array['order_number','material_type','products','custom_product','line_numbers','affected_qty',
               'product_cost','affected_product_cost','actual_shipping_cost','claim_issue','shipping_methods',
               'tracking_number','original_tracking','point_of_contact','limits_resolution','reprint_refund_value',
               'limits_shipping_cost','discount_value','total_order_value','problem','fault','approval']
$$;

create or replace function public.filing_status(f public.filings, t public.tickets) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_missing int;
begin
  if f.review_state = 'FILED' then return 'FILED'; end if;
  if f.review_state = 'NOT APPLICABLE' then return 'NOT APPLICABLE'; end if;
  if f.review_state = 'NEEDS REVIEW' then return 'NEEDS REVIEW'; end if;
  if f.kind = 'claim' and f.claim_eligibility is distinct from 'CONFIRMED' then return 'NEEDS REVIEW'; end if;
  if t.ticket_id is not null and exists (
       select 1 from public.field_conflicts c
       where c.ticket_id = t.ticket_id and c.status = 'OPEN' and c.field = any(private.answer_source_fields())) then
    return 'NEEDS REVIEW';
  end if;
  select count(*) into v_missing from jsonb_array_elements(public.filing_answers(f, t)) x
   where x->>'value' is null or trim(x->>'value') = '';
  return case when v_missing = 0 then 'READY TO FILE' else 'INCOMPLETE' end;
end $$;

-- ------------------------------------------------------------------ user-facing RPCs
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select private.role_of(auth.uid())::text
$$;

create or replace function public.update_record(
  p_entity text, p_id uuid, p_expected_version int, p_changes jsonb,
  p_clear text[] default '{}', p_confirm_zero text[] default '{}',
  p_reason text default null, p_idem text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  v := private.apply_changes(p_entity, p_id, p_expected_version, p_changes, p_clear, p_confirm_zero,
                             coalesce(p_reason, 'Manual edit'), auth.uid(), private.actor_label(auth.uid()), 'ui', p_idem);
  return private.idem_put(p_idem, auth.uid(), v);
end $$;

-- All-or-nothing bulk edit. p_items: [{entity,id,expected_version,changes,clear?,confirm_zero?}]
create or replace function public.bulk_update(p_items jsonb, p_reason text, p_idem text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; it jsonb; results jsonb := '[]'::jsonb;
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'VALIDATION: no records selected';
  end if;
  if jsonb_array_length(p_items) > 500 then raise exception 'VALIDATION: bulk edit is limited to 500 records'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    results := results || jsonb_build_array(private.apply_changes(
      it->>'entity', (it->>'id')::uuid, (it->>'expected_version')::int, it->'changes',
      coalesce(array(select jsonb_array_elements_text(coalesce(it->'clear','[]'::jsonb))), '{}'),
      coalesce(array(select jsonb_array_elements_text(coalesce(it->'confirm_zero','[]'::jsonb))), '{}'),
      'Bulk edit: ' || coalesce(p_reason, ''), auth.uid(), private.actor_label(auth.uid()), 'ui', p_idem));
  end loop;
  v := jsonb_build_object('ok', true, 'count', jsonb_array_length(results), 'results', results);
  return private.idem_put(p_idem, auth.uid(), v);
end $$;

create or replace function private.create_ticket(
  p_ticket_id text, p_order_number text, p_fields jsonb, p_confirm_zero text[],
  p_actor uuid, p_label text, p_source text, p_idem text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_key text; v_tid text := nullif(trim(p_ticket_id), ''); v_ord text := nullif(trim(p_order_number), ''); v jsonb; n int;
begin
  if v_tid is not null and v_tid !~ '^[0-9]+$' then raise exception 'VALIDATION: Ticket ID must contain digits only'; end if;
  if v_ord is not null and v_ord !~ '^[0-9]+$' then raise exception 'VALIDATION: Order number must contain digits only'; end if;
  if v_tid is null and v_ord is null then raise exception 'VALIDATION: enter a ticket ID, or an order number for an order-only record'; end if;
  if v_tid is not null then
    if exists (select 1 from public.tickets where ticket_id = v_tid) then
      raise exception 'DUPLICATE: ticket % already exists — open it instead', v_tid;
    end if;
    v_key := v_tid;
  else
    select count(*) + 1 into n from public.tickets where ticket_id is null and order_number = v_ord;
    v_key := 'ORD-' || v_ord || '-' || n;
  end if;
  begin
    insert into public.tickets(ticket_id, record_key, order_number, ticket_status, source, created_by, updated_by)
    values (v_tid, v_key, v_ord, case when p_source = 'import' then null else 'Open' end,
            case p_source when 'ai' then 'AI entry' when 'import' then 'Import' else 'Manual entry' end, p_actor, p_actor)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'DUPLICATE: ticket % already exists', coalesce(v_tid, v_key);
  end;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after, idempotency_key)
  values (p_actor, p_label, p_source, 'ticket', v_id, v_key, 'create', 'Created record', '{}'::jsonb,
          jsonb_build_object('ticket_id', v_tid, 'order_number', v_ord,
                             'ticket_status', case when p_source = 'import' then null else 'Open' end), p_idem);
  v := private.apply_changes('ticket', v_id, 1, coalesce(p_fields, '{}'::jsonb) - 'order_number', '{}', p_confirm_zero,
                             'Initial details', p_actor, p_label, p_source, p_idem);
  return jsonb_build_object('ok', true, 'id', v_id, 'record_key', v_key, 'version', v->'version', 'record', v->'record');
end $$;

create or replace function public.create_ticket(
  p_ticket_id text, p_order_number text default null, p_fields jsonb default '{}',
  p_confirm_zero text[] default '{}', p_idem text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  v := private.create_ticket(p_ticket_id, p_order_number, p_fields, p_confirm_zero, auth.uid(), private.actor_label(auth.uid()), 'ui', p_idem);
  return private.idem_put(p_idem, auth.uid(), v);
end $$;

create or replace function public.create_filing(p_ticket uuid, p_kind public.filing_kind, p_idem text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_id uuid; v_seq int; v_key text;
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  select record_key into v_key from public.tickets where id = p_ticket;
  if v_key is null then raise exception 'NOT_FOUND: ticket'; end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.filings where ticket_uuid = p_ticket and kind = p_kind;
  insert into public.filings(ticket_uuid, kind, seq, created_by, updated_by)
  values (p_ticket, p_kind, v_seq, auth.uid(), auth.uid()) returning id into v_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after, idempotency_key)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'filing', v_id, v_key, 'create',
          'Added to ' || upper(p_kind::text) || ' queue', '{}'::jsonb, jsonb_build_object('kind', p_kind, 'seq', v_seq), p_idem);
  return private.idem_put(p_idem, auth.uid(), jsonb_build_object('ok', true, 'id', v_id, 'seq', v_seq, 'version', 1));
end $$;

-- Review-state changes other than FILED. Reopening a filed record requires confirmation + reason.
create or replace function public.set_filing_state(
  p_filing uuid, p_expected_version int, p_state text, p_confirm boolean, p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f public.filings; v_key text; v_res public.filings;
begin
  perform private.require_write();
  if p_state not in ('ACTIVE','NEEDS REVIEW','NOT APPLICABLE') then
    raise exception 'VALIDATION: use mark_filed to record a filing';
  end if;
  if not coalesce(p_confirm, false) then
    raise exception 'CONFIRMATION_REQUIRED: confirm this status change';
  end if;
  select * into f from public.filings where id = p_filing for update;
  if not found then raise exception 'NOT_FOUND: filing'; end if;
  if f.version <> p_expected_version then
    raise exception 'STALE_VERSION: this filing changed since you opened it (now version %). Reload.', f.version;
  end if;
  if f.review_state = 'FILED' and nullif(trim(p_reason), '') is null then
    raise exception 'VALIDATION: give a reason for reopening a filed record';
  end if;
  update public.filings set review_state = p_state,
         filed_at = case when p_state <> 'FILED' then null else filed_at end,
         filed_by = case when p_state <> 'FILED' then null else filed_by end,
         filed_by_label = case when p_state <> 'FILED' then null else filed_by_label end,
         version = version + 1, updated_at = now(), updated_by = auth.uid()
   where id = p_filing returning * into v_res;
  select record_key into v_key from public.tickets where id = f.ticket_uuid;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'filing', p_filing, v_key,
          case when f.review_state = 'FILED' then 'reopen' else 'state' end,
          coalesce(nullif(trim(p_reason), ''), 'Status change'),
          jsonb_build_object('review_state', f.review_state, 'filed_at', f.filed_at, 'filed_by_label', f.filed_by_label),
          jsonb_build_object('review_state', p_state));
  return jsonb_build_object('ok', true, 'id', p_filing, 'version', v_res.version, 'review_state', v_res.review_state);
end $$;

-- Record that the official form WAS submitted. Requires explicit confirmation, a READY filing,
-- and the exact answers the user saw (if data changed meanwhile, the call is rejected).
create or replace function public.mark_filed(
  p_filing uuid, p_expected_version int, p_displayed_answers jsonb, p_confirm boolean, p_idem text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f public.filings; t public.tickets; v jsonb; v_answers jsonb; v_status text; v_snap uuid; v_next uuid; v_now timestamptz := now();
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  if not coalesce(p_confirm, false) then
    raise exception 'CONFIRMATION_REQUIRED: confirm that you already submitted the official form';
  end if;
  select * into f from public.filings where id = p_filing for update;
  if not found then raise exception 'NOT_FOUND: filing'; end if;
  if f.version <> p_expected_version then
    raise exception 'STALE_VERSION: this filing changed since you opened it (now version %). Reload and re-check the answers.', f.version;
  end if;
  select * into t from public.tickets where id = f.ticket_uuid for share;
  v_status := public.filing_status(f, t);
  if v_status <> 'READY TO FILE' then
    raise exception 'CONFLICT: this filing is %, not READY TO FILE', v_status;
  end if;
  v_answers := public.filing_answers(f, t);
  if p_displayed_answers is distinct from
     (select jsonb_agg(jsonb_build_object('label', x->>'label', 'value', x->>'value') order by (x->>'n')::int)
        from jsonb_array_elements(v_answers) x) then
    raise exception 'STALE_VERSION: the answers changed since they were displayed. Reload and re-check before marking filed.';
  end if;

  insert into public.filing_snapshots(filing_id, ticket_uuid, kind, answers, filed_at, filed_by, filed_by_label)
  values (f.id, f.ticket_uuid, f.kind, p_displayed_answers, v_now, auth.uid(), private.actor_label(auth.uid()))
  returning id into v_snap;
  update public.filings set review_state = 'FILED', filed_at = v_now, filed_by = auth.uid(),
         filed_by_label = private.actor_label(auth.uid()), version = version + 1, updated_at = v_now, updated_by = auth.uid()
   where id = f.id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after, idempotency_key)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'filing', f.id, t.record_key, 'filed',
          'User confirmed official ' || upper(f.kind::text) || ' submission',
          jsonb_build_object('review_state', f.review_state),
          jsonb_build_object('review_state', 'FILED', 'filed_at', v_now, 'snapshot_id', v_snap), p_idem);

  select q.id into v_next from public.filings q join public.tickets qt on qt.id = q.ticket_uuid
   where q.kind = f.kind and q.id <> f.id and q.review_state not in ('FILED','NOT APPLICABLE')
   order by qt.opened_on asc nulls last, qt.opened_time asc nulls last, qt.record_key limit 1;

  v := jsonb_build_object('ok', true, 'id', f.id, 'version', f.version + 1, 'snapshot_id', v_snap,
                          'filed_at', v_now, 'next_filing_id', v_next);
  return private.idem_put(p_idem, auth.uid(), v);
end $$;

create or replace function private.append_note(p_ticket uuid, p_body text, p_actor uuid, p_label text, p_source text, p_idem text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_key text;
begin
  if nullif(trim(p_body), '') is null then raise exception 'VALIDATION: note is empty'; end if;
  select record_key into v_key from public.tickets where id = p_ticket;
  if v_key is null then raise exception 'NOT_FOUND: ticket'; end if;
  insert into public.ticket_notes(ticket_uuid, body, created_by, author_label, source)
  values (p_ticket, trim(p_body), p_actor, p_label, p_source) returning id into v_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after, idempotency_key)
  values (p_actor, p_label, p_source, 'ticket', p_ticket, v_key, 'note', 'Appended note', null,
          jsonb_build_object('note_id', v_id, 'body', trim(p_body)), p_idem);
  return jsonb_build_object('ok', true, 'note_id', v_id, 'record_key', v_key);
end $$;

create or replace function public.append_note(p_ticket uuid, p_body text, p_idem text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  v := private.append_note(p_ticket, p_body, auth.uid(), private.actor_label(auth.uid()), 'ui', p_idem);
  return private.idem_put(p_idem, auth.uid(), v);
end $$;

-- Order lines, shipments, resolutions, affected lines.
create or replace function public.create_subrecord(p_entity text, p_parent jsonb, p_fields jsonb,
  p_confirm_zero text[] default '{}', p_idem text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_id uuid; v_ord text; v_ticket uuid;
begin
  perform private.require_write();
  v := private.idem_get(p_idem); if v is not null then return v; end if;
  v_ticket := nullif(p_parent->>'ticket_uuid', '')::uuid;
  v_ord := nullif(trim(p_parent->>'order_number'), '');
  if v_ord is not null and v_ord !~ '^[0-9]+$' then raise exception 'VALIDATION: order number must be digits'; end if;
  case p_entity
    when 'order_line' then
      if v_ord is null then raise exception 'VALIDATION: order number required'; end if;
      insert into public.order_lines(order_number, updated_by) values (v_ord, auth.uid()) returning id into v_id;
    when 'shipment' then
      if v_ord is null then raise exception 'VALIDATION: order number required'; end if;
      insert into public.shipments(order_number, ticket_uuid, updated_by) values (v_ord, v_ticket, auth.uid()) returning id into v_id;
    when 'resolution' then
      if v_ticket is null then raise exception 'VALIDATION: ticket required'; end if;
      insert into public.resolutions(ticket_uuid, updated_by) values (v_ticket, auth.uid()) returning id into v_id;
    when 'affected_line' then
      if v_ticket is null or p_parent->>'order_line_id' is null then raise exception 'VALIDATION: ticket and order line required'; end if;
      insert into public.affected_lines(ticket_uuid, order_line_id, updated_by)
      values (v_ticket, (p_parent->>'order_line_id')::uuid, auth.uid()) returning id into v_id;
    else raise exception 'VALIDATION: unknown record type %', p_entity;
  end case;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after, idempotency_key)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', p_entity, v_id,
          coalesce((select record_key from public.tickets where id = v_ticket), 'ORDER ' || v_ord),
          'create', 'Created ' || p_entity, '{}'::jsonb, p_parent, p_idem);
  v := private.apply_changes(p_entity, v_id, 1, p_fields, '{}', p_confirm_zero, 'Initial details',
                             auth.uid(), private.actor_label(auth.uid()), 'ui', p_idem);
  return private.idem_put(p_idem, auth.uid(), jsonb_build_object('ok', true, 'id', v_id, 'version', v->'version'));
end $$;

-- Undo = a new audited change that restores the previous values (history is never deleted).
create or replace function public.revert_audit(p_audit_id bigint, p_confirm boolean, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.audit_log; v_cur jsonb; k text; v_changes jsonb := '{}'::jsonb; v_clear text[] := '{}'; v_zero text[] := '{}';
begin
  perform private.require_write();
  if not coalesce(p_confirm, false) then raise exception 'CONFIRMATION_REQUIRED: confirm the undo'; end if;
  select * into a from public.audit_log where id = p_audit_id;
  if not found then raise exception 'NOT_FOUND: audit entry'; end if;
  if a.action <> 'update' or private.entity_table(a.entity) is null then
    raise exception 'VALIDATION: only field edits can be undone here (use reopen for filings)';
  end if;
  execute format('select to_jsonb(t) from public.%I t where id = $1', private.entity_table(a.entity)) into v_cur using a.entity_id;
  for k in select jsonb_object_keys(a.after) loop
    if (v_cur -> k) is distinct from (a.after -> k) and not (private.jnull(v_cur -> k) and private.jnull(a.after -> k)) then
      raise exception 'CONFLICT: % has changed again since this edit; undo it manually', k;
    end if;
    if private.jnull(a.before -> k) then v_clear := v_clear || k;
    else v_changes := v_changes || jsonb_build_object(k, a.before -> k); v_zero := v_zero || k; end if;
  end loop;
  return private.apply_changes(a.entity, a.entity_id, (v_cur->>'version')::int, v_changes, v_clear, v_zero,
                               coalesce(p_reason, 'Undo of change #' || p_audit_id), auth.uid(),
                               private.actor_label(auth.uid()), 'ui', null, p_audit_id, 'update');
end $$;

create or replace function public.resolve_conflict(p_conflict bigint, p_resolution text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.field_conflicts;
begin
  perform private.require_write();
  if nullif(trim(p_resolution), '') is null then raise exception 'VALIDATION: describe how the conflict was resolved'; end if;
  update public.field_conflicts set status = 'RESOLVED', resolution = trim(p_resolution), resolved_at = now(), resolved_by = auth.uid()
   where id = p_conflict and status = 'OPEN' returning * into c;
  if not found then raise exception 'NOT_FOUND: open conflict'; end if;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'field_conflict', null, c.ticket_id, 'resolve',
          trim(p_resolution), jsonb_build_object('status', 'OPEN', 'field', c.field), jsonb_build_object('status', 'RESOLVED'));
  return jsonb_build_object('ok', true, 'id', c.id);
end $$;

create or replace function public.set_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  if not private.is_owner() then raise exception 'FORBIDDEN: only the owner can change settings'; end if;
  if p_key not in ('claims_form_url','limits_form_url','backup_holidays','backup_enabled') then
    raise exception 'VALIDATION: unknown setting %', p_key;
  end if;
  if p_key like '%_url' and jsonb_typeof(p_value) <> 'null' and (p_value #>> '{}') !~ '^https://[^[:space:]]+$' then
    raise exception 'VALIDATION: enter a valid https link';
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

create or replace function public.set_user_access(p_user uuid, p_role public.app_role, p_active boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old public.app_users;
begin
  if not private.is_owner() then raise exception 'FORBIDDEN: only the owner can manage users'; end if;
  if p_user = auth.uid() and (p_role <> 'owner' or not p_active) then
    raise exception 'VALIDATION: you cannot remove your own owner access';
  end if;
  select * into v_old from public.app_users where user_id = p_user for update;
  if not found then raise exception 'NOT_FOUND: user is not on the allowlist'; end if;
  update public.app_users set role = p_role, active = p_active where user_id = p_user;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'ui', 'user', p_user, v_old.email, 'update', 'User access changed',
          jsonb_build_object('role', v_old.role, 'active', v_old.active), jsonb_build_object('role', p_role, 'active', p_active));
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ AI actions (service_role only; called by the ai-gateway edge function)
create or replace function private.ai_client(p_client uuid, p_scope text) returns public.ai_clients
language plpgsql security definer set search_path = '' as $$
declare c public.ai_clients;
begin
  select * into c from public.ai_clients where id = p_client and active;
  if not found then raise exception 'FORBIDDEN: AI client is not active'; end if;
  if p_scope is not null and not (p_scope = any(c.scopes)) then
    raise exception 'FORBIDDEN: AI client lacks the % permission', p_scope;
  end if;
  update public.ai_clients set last_used_at = now() where id = p_client;
  return c;
end $$;

create or replace function public.ai_lookup_ticket(p_client uuid, p_ticket_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.tickets;
begin
  perform private.ai_client(p_client, 'read');
  select * into t from public.tickets where ticket_id = trim(p_ticket_id) or record_key = trim(p_ticket_id);
  if not found then return jsonb_build_object('found', false, 'ticket_id', p_ticket_id); end if;
  return jsonb_build_object(
    'found', true,
    'ticket', to_jsonb(t) - 'created_by' - 'updated_by',
    'filings', coalesce((select jsonb_agg(jsonb_build_object(
        'filing_id', f.id, 'kind', f.kind, 'seq', f.seq, 'version', f.version,
        'status', public.filing_status(f, t), 'answers', public.filing_answers(f, t),
        'claim_eligibility', f.claim_eligibility, 'filed_at', f.filed_at) order by f.kind, f.seq)
      from public.filings f where f.ticket_uuid = t.id), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.created_at, 'by', n.author_label, 'body', n.body) order by n.id)
      from public.ticket_notes n where n.ticket_uuid = t.id), '[]'::jsonb),
    'open_conflicts', coalesce((select jsonb_agg(jsonb_build_object('field', c.field, 'selected', c.selected_value, 'alternatives', c.alternatives))
      from public.field_conflicts c where c.ticket_id = t.ticket_id and c.status = 'OPEN'), '[]'::jsonb));
end $$;

-- Preview: validates every change, never includes blanks, and separates fills from overwrites.
-- Known values are only overwritten when listed in p_overwrite_fields.
create or replace function public.ai_preview_patch(
  p_client uuid, p_ticket_id text, p_order_number text, p_field_changes jsonb, p_evidence text,
  p_expected_version int, p_filing_id uuid default null, p_overwrite_fields text[] default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.ai_clients; t public.tickets; f public.filings; v_entity text; v_id uuid; v_cur jsonb; v_ver int;
  k text; v_def public.field_defs; v_new jsonb; v_apply jsonb := '{}'::jsonb; v_before jsonb := '{}'::jsonb;
  v_skipped jsonb := '[]'::jsonb; v_conflicts jsonb := '[]'::jsonb; v_prev uuid;
begin
  v_entity := case when p_filing_id is null then 'ticket' else 'filing' end;
  c := private.ai_client(p_client, case when v_entity = 'ticket' then 'tickets:write' else 'filings:write' end);
  if nullif(trim(p_evidence), '') is null then raise exception 'VALIDATION: evidence is required (quote the source of each value)'; end if;
  select * into t from public.tickets where ticket_id = trim(p_ticket_id);
  if not found then raise exception 'NOT_FOUND: ticket % does not exist. Create it in CSR Desk first.', p_ticket_id; end if;
  if nullif(trim(p_order_number), '') is not null and t.order_number is not null and t.order_number <> trim(p_order_number) then
    raise exception 'CONFLICT: order % does not match ticket % (order %). Stopped — nothing saved.', p_order_number, t.ticket_id, t.order_number;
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

  -- Validate cross-field product rules now so a commit cannot fail on them later.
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
                            'expires_in_minutes', 30,
                            'message', 'Show this preview to the user. Commit only after they approve it.');
end $$;

create or replace function public.ai_commit_patch(p_client uuid, p_preview_id uuid, p_idem text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.ai_clients; p public.ai_previews; v jsonb;
begin
  if nullif(trim(p_idem), '') is null then raise exception 'VALIDATION: idempotency_key is required'; end if;
  v := private.idem_get('ai:' || p_idem); if v is not null then return v; end if;
  select * into p from public.ai_previews where id = p_preview_id for update;
  if not found or p.client_id <> p_client then raise exception 'NOT_FOUND: preview'; end if;
  c := private.ai_client(p_client, case when p.entity = 'ticket' then 'tickets:write' else 'filings:write' end);
  if p.status <> 'PENDING' then raise exception 'CONFLICT: preview is already %', p.status; end if;
  if p.expires_at < now() then
    update public.ai_previews set status = 'EXPIRED' where id = p.id;
    raise exception 'CONFLICT: preview expired — create a new preview';
  end if;
  v := private.apply_changes(p.entity, p.entity_id, p.expected_version, p.changes, '{}', '{}',
                             'AI update — evidence: ' || p.evidence, null, 'AI: ' || c.name, 'ai', 'ai:' || p_idem);
  update public.ai_previews set status = 'COMMITTED', committed_at = now(), result = v where id = p.id;
  v := jsonb_build_object('ok', true, 'saved', v->'changed', 'record_key', p.record_key, 'entity', p.entity,
                          'version', v->'version', 'changes', v->'changes', 'record', v->'record');
  return private.idem_put('ai:' || p_idem, null, v);
end $$;

create or replace function public.ai_append_note(p_client uuid, p_ticket_id text, p_body text, p_idem text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.ai_clients; t public.tickets; v jsonb;
begin
  c := private.ai_client(p_client, 'tickets:write');
  if nullif(trim(p_idem), '') is null then raise exception 'VALIDATION: idempotency_key is required'; end if;
  v := private.idem_get('ai:' || p_idem); if v is not null then return v; end if;
  select * into t from public.tickets where ticket_id = trim(p_ticket_id);
  if not found then raise exception 'NOT_FOUND: ticket %', p_ticket_id; end if;
  v := private.append_note(t.id, p_body, null, 'AI: ' || c.name, 'ai', 'ai:' || p_idem);
  return private.idem_put('ai:' || p_idem, null, v);
end $$;

create or replace function public.ai_list_missing_fields(p_client uuid, p_kind text default null, p_limit int default 50)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.ai_client(p_client, 'read');
  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.opened_on nulls last, x.ticket_id)
    from (
      select t.ticket_id, t.order_number, t.opened_on, f.kind, f.id as filing_id, f.version,
             public.filing_status(f, t) as status,
             (select jsonb_agg(a->>'label') from jsonb_array_elements(public.filing_answers(f, t)) a
               where a->>'value' is null) as missing
      from public.filings f join public.tickets t on t.id = f.ticket_uuid
      where (p_kind is null or f.kind::text = p_kind)
        and f.review_state not in ('FILED','NOT APPLICABLE')
        and public.filing_status(f, t) in ('INCOMPLETE','NEEDS REVIEW')
      order by t.opened_on nulls last, t.ticket_id
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) x), '[]'::jsonb);
end $$;
