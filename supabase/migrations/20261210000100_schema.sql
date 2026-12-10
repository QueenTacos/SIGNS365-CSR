-- CSR Desk core schema
-- Database is the single source of truth. All writes go through audited RPCs (see 0200).
-- Identifiers (ticket, order, tracking) are TEXT so leading zeros are preserved.
-- Money is numeric(12,2); NULL means unknown. Dates are America/Detroit local values.

create schema if not exists private;

-- ---------------------------------------------------------------- reference data
create table public.material_types (
  code        text primary key,               -- BANNER, RIGID, ...
  form_label  text not null,                  -- BANNER PRODUCTS, PAPER PRODUCTS, ...
  sort_order  int  not null
);

create table public.product_catalog (
  material_type        text not null references public.material_types(code),
  product              text not null,
  sort_order           int  not null,
  requires_description boolean not null default false,  -- RIGID "Other"
  primary key (material_type, product)
);

create table public.option_lists (
  list_name  text not null,
  value      text not null,
  sort_order int  not null,
  primary key (list_name, value)
);

-- Field metadata drives validation (server) and forms (UI).
create table public.field_defs (
  entity      text not null,         -- ticket | filing | order_line | shipment | resolution | affected_line
  field       text not null,
  label       text not null,
  ftype       text not null,         -- text | digits | tracking | money | posint | decimal | date | time | url | bool | list | list_array | material | products | initials
  list_name   text,
  kinds       text[],                -- filing only: which filing kinds use the field
  sort_order  int  not null,
  editable    boolean not null default true,
  primary key (entity, field)
);

-- ---------------------------------------------------------------- users
create type public.app_role as enum ('owner','editor','viewer');

create table public.app_users (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null unique,
  display_name text,
  role         public.app_role not null default 'viewer',
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------- orders
create table public.orders (
  id           uuid primary key default gen_random_uuid(),
  order_number text not null unique check (order_number ~ '^[0-9]+$'),
  created_at   timestamptz not null default now()
);

create table public.tickets (
  id                    uuid primary key default gen_random_uuid(),
  ticket_id             text unique check (ticket_id ~ '^[0-9]+$'),   -- NULL = order-only record
  record_key            text not null unique,                          -- ticket_id, or independent ORD-… key
  order_number          text references public.orders(order_number) on update cascade,
  customer_contact      text,
  opened_on             date,
  opened_time           time,
  opened_tz             text not null default 'America/Detroit',
  ticket_status         text,
  closed_on             date,
  material_type         text references public.material_types(code),
  material              text,
  line_size_qty         text,
  issue                 text,
  fault                 text,           -- detailed internal language, preserved
  resolution            text,           -- detailed internal language, preserved
  reprint_order         text,
  delivery              text,
  order_subtotal        numeric(12,2) check (order_subtotal >= 0),
  customer_shipping     numeric(12,2) check (customer_shipping >= 0),
  order_total           numeric(12,2) check (order_total >= 0),
  shipping_waiver       numeric(12,2) check (shipping_waiver >= 0),
  limits_value          numeric(12,2) check (limits_value >= 0),      -- legacy value; suggestion only
  affected_product_cost numeric(12,2) check (affected_product_cost >= 0),
  actual_shipping_cost  numeric(12,2) check (actual_shipping_cost >= 0),  -- actual FedEx cost, NOT customer charge
  original_tracking     text,
  shipping_methods      text[],
  order_url             text,
  point_of_contact      text,
  claim_number          text,
  last_action           text,
  legacy_status         text,           -- original status text from source, evidence only
  source                text,
  extra                 jsonb not null default '{}'::jsonb,  -- unmapped source fields with provenance
  version               int  not null default 1,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz not null default now(),
  updated_by            uuid
);
create index tickets_order_idx  on public.tickets(order_number);
create index tickets_opened_idx on public.tickets(opened_on, opened_time);

create table public.order_lines (
  id            uuid primary key default gen_random_uuid(),
  order_number  text not null references public.orders(order_number) on update cascade,
  line_number   text,
  description   text,
  size          text,
  quantity      int check (quantity > 0),
  billable_sqft numeric(12,3) check (billable_sqft >= 0),   -- billable site value only, never geometry
  billable_sqin numeric(12,3) check (billable_sqin >= 0),
  unit_price    numeric(12,2) check (unit_price >= 0),
  line_total    numeric(12,2) check (line_total >= 0),
  version       int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);
create index order_lines_order_idx on public.order_lines(order_number);

create table public.affected_lines (
  id            uuid primary key default gen_random_uuid(),
  ticket_uuid   uuid not null references public.tickets(id),
  order_line_id uuid not null references public.order_lines(id),
  affected_qty  int check (affected_qty > 0),
  notes         text,
  version       int not null default 1,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  unique (ticket_uuid, order_line_id)
);

create table public.shipments (
  id              uuid primary key default gen_random_uuid(),
  order_number    text not null references public.orders(order_number) on update cascade,
  ticket_uuid     uuid references public.tickets(id),
  tracking_number text,
  carrier         text,
  service         text,
  is_call_tag     boolean not null default false,
  ship_date       date,
  actual_cost     numeric(12,2) check (actual_cost >= 0),      -- carrier cost
  customer_charge numeric(12,2) check (customer_charge >= 0),  -- what the customer paid
  notes           text,
  version         int not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);
create index shipments_order_idx on public.shipments(order_number);

create table public.resolutions (
  id              uuid primary key default gen_random_uuid(),
  ticket_uuid     uuid not null references public.tickets(id),
  resolution_type text,
  status          text,          -- OFFERED is not the same as COMPLETED
  amount          numeric(12,2) check (amount >= 0),
  shipping_waived numeric(12,2) check (shipping_waived >= 0),
  decided_by      text,
  decided_on      date,
  notes           text,
  version         int not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

-- ---------------------------------------------------------------- filings
create type public.filing_kind as enum ('claim','limits');

create table public.filings (
  id                   uuid primary key default gen_random_uuid(),
  ticket_uuid          uuid not null references public.tickets(id),
  kind                 public.filing_kind not null,
  seq                  int  not null default 1,
  review_state         text not null default 'ACTIVE'
                       check (review_state in ('ACTIVE','NEEDS REVIEW','FILED','NOT APPLICABLE')),
  legacy_status        text,
  claim_eligibility    text,
  material_type        text references public.material_types(code),
  products             text[],
  custom_product       text,
  line_numbers         text,
  affected_qty         int check (affected_qty > 0),
  product_cost         numeric(12,2) check (product_cost >= 0),
  actual_shipping_cost numeric(12,2) check (actual_shipping_cost >= 0),
  claim_issue          text,
  claim_issue_other    text,
  shipping_methods     text[],
  tracking_number      text,
  point_of_contact     text,
  limits_resolution    text,
  reprint_refund_value numeric(12,2) check (reprint_refund_value >= 0),
  limits_shipping_cost numeric(12,2) check (limits_shipping_cost >= 0),
  discount_value       numeric(12,2) check (discount_value >= 0),
  total_order_value    numeric(12,2) check (total_order_value >= 0),
  problem              text,
  fault                text,
  approval             text,
  approval_initials    text,
  claim_number         text,
  filed_at             timestamptz,
  filed_by             uuid,
  filed_by_label       text,
  version              int not null default 1,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  updated_at           timestamptz not null default now(),
  updated_by           uuid,
  unique (ticket_uuid, kind, seq)
);
create index filings_kind_idx on public.filings(kind, review_state);

create table public.filing_snapshots (
  id            uuid primary key default gen_random_uuid(),
  filing_id     uuid not null references public.filings(id),
  ticket_uuid   uuid not null references public.tickets(id),
  kind          public.filing_kind not null,
  answers       jsonb not null,
  filed_at      timestamptz not null default now(),
  filed_by      uuid,
  filed_by_label text,
  source        text not null default 'ui'   -- ui | import (original filing history)
);

create table public.ticket_notes (
  id           bigint generated always as identity primary key,
  ticket_uuid  uuid not null references public.tickets(id),
  body         text not null check (length(trim(body)) > 0),
  created_at   timestamptz not null default now(),
  created_by   uuid,
  author_label text,
  source       text not null default 'ui'      -- ui | ai | import
);
create index ticket_notes_ticket_idx on public.ticket_notes(ticket_uuid);

-- ---------------------------------------------------------------- import & provenance
create table public.import_batches (
  id          uuid primary key default gen_random_uuid(),
  source_file text not null,
  mode        text not null check (mode in ('dry_run','commit')),
  status      text not null default 'running',
  counts      jsonb not null default '{}'::jsonb,
  report      jsonb not null default '{}'::jsonb,
  storage_path text,
  created_at  timestamptz not null default now(),
  created_by  uuid
);

create table public.raw_source_rows (
  id          bigint generated always as identity primary key,
  batch_id    uuid references public.import_batches(id),
  source_file text not null,
  sheet       text not null,
  row_number  int,
  ticket_id   text,
  order_number text,
  data        jsonb not null
);
create index raw_rows_ticket_idx on public.raw_source_rows(ticket_id);
create index raw_rows_order_idx  on public.raw_source_rows(order_number);

create table public.field_conflicts (
  id             bigint generated always as identity primary key,
  batch_id       uuid references public.import_batches(id),
  ticket_id      text,
  order_number   text,
  field          text not null,
  selected_value text,
  alternatives   text,
  status         text not null default 'OPEN' check (status in ('OPEN','RESOLVED')),
  resolution     text,
  resolved_at    timestamptz,
  resolved_by    uuid
);
create index field_conflicts_ticket_idx on public.field_conflicts(ticket_id);

-- ---------------------------------------------------------------- audit, idempotency, settings
create table public.audit_log (
  id              bigint generated always as identity primary key,
  at              timestamptz not null default now(),
  actor           uuid,
  actor_label     text,
  source          text not null,        -- ui | ai | import | system
  entity          text not null,
  entity_id       uuid,
  record_key      text,
  action          text not null,
  reason          text,
  before          jsonb,
  after           jsonb,
  idempotency_key text,
  reverts_audit_id bigint references public.audit_log(id)
);
create index audit_entity_idx on public.audit_log(entity_id);
create index audit_key_idx    on public.audit_log(record_key);

create table public.write_requests (
  idempotency_key text primary key,
  actor           uuid,
  result          jsonb not null,
  created_at      timestamptz not null default now()
);

create table public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.backup_runs (
  id          uuid primary key default gen_random_uuid(),
  run_date    date not null,
  version_label text,
  kind        text not null check (kind in ('scheduled','manual')),
  status      text not null check (status in ('running','succeeded','failed','skipped')),
  file_path   text,
  bytes       bigint,
  sha256      text,
  row_counts  jsonb,
  error       text,
  started_at  timestamptz not null default now(),
  finished_at timestamptz
);
create unique index backup_runs_one_scheduled_success
  on public.backup_runs(run_date) where kind = 'scheduled' and status = 'succeeded';

-- ---------------------------------------------------------------- AI access
create table public.ai_clients (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,        -- e.g. "Claude", "ChatGPT"
  key_hash     text not null unique,        -- sha256 hex of API key; key itself is never stored
  scopes       text[] not null default array['read'],   -- read | tickets:write | filings:write
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

create table public.ai_previews (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.ai_clients(id),
  entity           text not null,
  entity_id        uuid not null,
  record_key       text not null,
  expected_version int  not null,
  changes          jsonb not null,
  before           jsonb not null,
  evidence         text not null,
  status           text not null default 'PENDING' check (status in ('PENDING','COMMITTED','EXPIRED','REJECTED')),
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '30 minutes',
  committed_at     timestamptz,
  result           jsonb
);

-- ---------------------------------------------------------------- immutability guards
create or replace function private.block_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'IMMUTABLE: % rows cannot be changed or deleted', tg_table_name;
end $$;

create trigger audit_log_immutable        before update or delete on public.audit_log        for each row execute function private.block_mutation();
create trigger ticket_notes_immutable     before update or delete on public.ticket_notes     for each row execute function private.block_mutation();
create trigger filing_snapshots_immutable before update or delete on public.filing_snapshots for each row execute function private.block_mutation();
create trigger raw_rows_immutable         before update or delete on public.raw_source_rows  for each row execute function private.block_mutation();

-- History is never deleted: block deletes on business records too.
create trigger tickets_no_delete  before delete on public.tickets  for each row execute function private.block_mutation();
create trigger filings_no_delete  before delete on public.filings  for each row execute function private.block_mutation();

-- Auto-register orders referenced by tickets/lines/shipments.
create or replace function private.ensure_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.order_number is not null then
    insert into public.orders(order_number) values (new.order_number) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger tickets_ensure_order     before insert or update of order_number on public.tickets     for each row execute function private.ensure_order();
create trigger order_lines_ensure_order before insert or update of order_number on public.order_lines for each row execute function private.ensure_order();
create trigger shipments_ensure_order   before insert or update of order_number on public.shipments   for each row execute function private.ensure_order();
