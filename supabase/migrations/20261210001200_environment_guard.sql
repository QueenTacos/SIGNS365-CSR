-- Import lock hardening (review item 2).
-- A file name can no longer mark data as fictional. Instead:
--  * Each project records its environment in private.deployment (set by the operator with SQL, not from the app).
--    Unknown/missing = treated as PRODUCTION (fail-safe).
--  * PRODUCTION: committing an import requires the owner's recorded company authorization (import_authorized).
--  * DEVELOPMENT: real-data authorization can never be enabled, and database triggers reject any ticket,
--    source row or review row that does not use the reserved fictional identifiers:
--      ticket IDs 900000–999999, order numbers starting 0009 (10 digits), customer/contact starting "Test ".
--    This applies to every write path (app, import, AI), not only imports.

create table if not exists private.deployment (
  id          boolean primary key default true check (id),
  environment text not null check (environment in ('development','production')),
  set_at      timestamptz not null default now()
);
revoke all on private.deployment from public, anon, authenticated;

create or replace function private.environment() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select environment from private.deployment), 'production')
$$;

create or replace function public.app_environment() returns text
language sql stable security definer set search_path = '' as $$
  select case when private.can_read() then private.environment() end
$$;
revoke all on function public.app_environment() from public, anon;
grant execute on function public.app_environment() to authenticated;

create or replace function private.is_fictional_ticket(p_ticket text) returns boolean
language sql immutable set search_path = '' as $$
  select p_ticket is null or (p_ticket ~ '^[0-9]{6}$' and p_ticket::int between 900000 and 999999)
$$;
create or replace function private.is_fictional_order(p_order text) returns boolean
language sql immutable set search_path = '' as $$
  select p_order is null or p_order ~ '^0009[0-9]{6}$'
$$;

create or replace function private.dev_fictional_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new);
begin
  if private.environment() <> 'development' then return new; end if;
  if not private.is_fictional_ticket(j->>'ticket_id') then
    raise exception 'VALIDATION: development project accepts fictional ticket IDs only (900000–999999), got %', j->>'ticket_id';
  end if;
  if not private.is_fictional_order(j->>'order_number') then
    raise exception 'VALIDATION: development project accepts fictional order numbers only (0009xxxxxx), got %', j->>'order_number';
  end if;
  if tg_table_name = 'tickets' and j->>'customer_contact' is not null and j->>'customer_contact' !~ '^Test ' then
    raise exception 'VALIDATION: development project accepts fictional customer names only (must start with "Test ")';
  end if;
  return new;
end $$;

create trigger tickets_dev_fictional_guard before insert or update on public.tickets
  for each row execute function private.dev_fictional_guard();
create trigger raw_rows_dev_fictional_guard before insert on public.raw_source_rows
  for each row execute function private.dev_fictional_guard();
create trigger conflicts_dev_fictional_guard before insert on public.field_conflicts
  for each row execute function private.dev_fictional_guard();
create trigger order_lines_dev_fictional_guard before insert or update on public.order_lines
  for each row execute function private.dev_fictional_guard();
create trigger shipments_dev_fictional_guard before insert or update on public.shipments
  for each row execute function private.dev_fictional_guard();

alter table public.import_batches add column if not exists environment text;

-- No filename-based bypass any more.
create or replace function public.import_begin(p_source_file text, p_mode text, p_counts jsonb, p_report jsonb default '{}')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_auth boolean; v_env text := private.environment();
begin
  perform private.require_owner();
  if p_mode not in ('dry_run','commit') then raise exception 'VALIDATION: mode must be dry_run or commit'; end if;
  if p_mode = 'commit' and v_env = 'production' then
    select coalesce((value #>> '{}')::boolean, false) into v_auth from public.app_settings where key = 'import_authorized';
    if not coalesce(v_auth, false) then
      raise exception 'FORBIDDEN: real data import is locked until company authorization is recorded in Settings';
    end if;
  end if;
  insert into public.import_batches(source_file, mode, status, counts, report, created_by, environment)
  values (p_source_file, p_mode, case when p_mode = 'dry_run' then 'complete' else 'running' end, p_counts, p_report, auth.uid(), v_env)
  returning id into v_id;
  insert into public.audit_log(actor, actor_label, source, entity, entity_id, record_key, action, reason, after)
  values (auth.uid(), private.actor_label(auth.uid()), 'import', 'import_batch', v_id, p_source_file, p_mode,
          'Import ' || p_mode || ' (' || v_env || ')', p_counts);
  return v_id;
end $$;

-- Real-data authorization cannot be switched on in a development project.
create or replace function public.set_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  if not private.is_owner() then raise exception 'FORBIDDEN: only the owner can change settings'; end if;
  if p_key not in ('claims_form_url','limits_form_url','backup_holidays','backup_enabled','import_authorized') then
    raise exception 'VALIDATION: unknown setting %', p_key;
  end if;
  if p_key = 'import_authorized' and p_value = 'true'::jsonb and private.environment() = 'development' then
    raise exception 'FORBIDDEN: real data can never be authorized in the development project';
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

revoke execute on function private.environment(), private.is_fictional_ticket(text), private.is_fictional_order(text) from public, anon;
