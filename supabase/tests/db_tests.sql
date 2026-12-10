-- Database acceptance tests (fictional data only). Run: scripts/test-db.sh
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ---------- fixtures (as superuser)
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000000a1','owner@example.test'),
  ('00000000-0000-0000-0000-0000000000a2','editor@example.test'),
  ('00000000-0000-0000-0000-0000000000a3','viewer@example.test'),
  ('00000000-0000-0000-0000-0000000000a4','outsider@example.test');
insert into public.app_users(user_id, email, display_name, role) values
  ('00000000-0000-0000-0000-0000000000a1','owner@example.test','Owner','owner'),
  ('00000000-0000-0000-0000-0000000000a2','editor@example.test','Editor','editor'),
  ('00000000-0000-0000-0000-0000000000a3','viewer@example.test','Viewer','viewer');

create schema if not exists t;
create or replace function t.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p)::text, false);
end $$;
create or replace function t.expect_error(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not like p_like then
      raise exception 'expected error like "%" but got "%"', p_like, sqlerrm;
    end if;
    return;
  end;
  raise exception 'expected error like "%" but statement succeeded: %', p_like, p_sql;
end $$;
create or replace function t.ok(p boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;
grant usage on schema t to anon, authenticated, service_role;
grant execute on all functions in schema t to anon, authenticated, service_role;
create table t.ctx (k text primary key, v text);
grant all on t.ctx to anon, authenticated, service_role;
set client_min_messages = notice;

-- ================= Gate 1: anonymous and non-allowlisted access is denied
set role anon;
select t.expect_error('select count(*) from public.tickets', '%permission denied%');
select t.expect_error($$select public.create_ticket('100001')$$, '%permission denied%');
select t.ok(true, 'anon cannot read tables or call RPCs');
reset role;

set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a4');
select t.ok((select count(*) from public.material_types) = 0, 'non-allowlisted user sees no rows');
select t.expect_error($$select public.create_ticket('100001')$$, 'FORBIDDEN:%');
select t.expect_error($$insert into public.tickets(record_key) values ('x')$$, '%permission denied%');
select t.ok(true, 'non-allowlisted user cannot write');

-- viewer: read only
select t.as_user('00000000-0000-0000-0000-0000000000a3');
select t.ok((select count(*) from public.material_types) = 7, 'viewer can read reference data');
select t.expect_error($$select public.create_ticket('100001')$$, 'FORBIDDEN:%');
select t.expect_error($$update public.tickets set issue = 'x'$$, '%permission denied%');
select t.ok(true, 'viewer cannot write');

-- ================= Gate 2: create, duplicates, leading zeros, shared orders, stale writes
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select public.create_ticket('100001', '000000000001',
  '{"customer_contact":"Demo Customer","opened_on":"2026-12-01","opened_time":"09:00","material_type":"RIGID",
    "material":"Foamcore SS","issue":"Late","fault":"FedEx Error","resolution":"Refund offered",
    "ticket_status":"Closed","affected_product_cost":"70","actual_shipping_cost":22.24,
    "original_tracking":"0001234567890","limits_value":"70"}'::jsonb);
select t.ok((select order_number from public.tickets where ticket_id = '100001') = '000000000001', 'order # keeps leading zeros');
select t.ok((select original_tracking from public.tickets where ticket_id = '100001') = '0001234567890', 'tracking keeps leading zeros');
select t.ok((select affected_product_cost from public.tickets where ticket_id = '100001') = 70.00, 'money stored exactly');
select t.ok((select customer_shipping from public.tickets where ticket_id = '100001') is null, 'unknown values stay null');
select t.expect_error($$select public.create_ticket('100001')$$, 'DUPLICATE:%');
select t.ok(true, 'duplicate ticket ID rejected');
select public.create_ticket('100002', '000000000001', '{"material_type":"BANNER","opened_on":"2026-11-20"}');
select t.ok((select count(*) from public.tickets where order_number = '000000000001') = 2, 'two tickets can share one order');
select public.create_ticket(null, '000000000001', '{}');
select t.ok((select record_key from public.tickets where ticket_id is null) = 'ORD-000000000001-1', 'order-only row gets independent ID');
select t.expect_error($$select public.create_ticket('12AB')$$, 'VALIDATION:%');
select t.expect_error($$select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 2, '{"order_number": 1}'::jsonb)$$, 'VALIDATION:%leading zeros%');
select t.ok(true, 'numeric identifiers rejected (must be text)');

-- blank never overwrites; explicit clear is logged
select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 2,
  '{"customer_contact":"", "issue": null}'::jsonb);
select t.ok((select customer_contact from public.tickets where ticket_id='100001') = 'Demo Customer', 'blank input does not overwrite');
select t.ok((select version from public.tickets where ticket_id='100001') = 2, 'no-op edit does not bump version');

-- stale version rejected
select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 2, '{"delivery":"2026-12-03"}');
select t.expect_error($$select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 2, '{"delivery":"x"}')$$, 'STALE_VERSION:%');
select t.ok(true, 'stale concurrent write rejected');

-- zero requires confirmation
select t.expect_error($$select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 3, '{"shipping_waiver":"0"}')$$, 'CONFIRMATION_REQUIRED:%');
select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 3, '{"shipping_waiver":"0"}', '{}', array['shipping_waiver']);
select t.ok((select shipping_waiver from public.tickets where ticket_id='100001') = 0, 'confirmed zero saved');

-- validation of lists
select t.expect_error($$select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 4, '{"shipping_methods":["GROUND"]}')$$, 'VALIDATION:%');
select t.expect_error($$select public.update_record('ticket', (select id from public.tickets where ticket_id='100001'), 4, '{"material_type":"Rigid"}')$$, 'VALIDATION:%');
select t.ok(true, 'invalid options rejected (exact spellings)');

-- audit
select t.ok((select count(*) from public.audit_log where record_key = '100001') >= 4, 'changes are audited');
select t.expect_error($$delete from public.audit_log$$, '%permission denied%');
reset role;
select t.expect_error($$delete from public.audit_log$$, 'IMMUTABLE:%');
select t.expect_error($$delete from public.tickets$$, 'IMMUTABLE:%');
select t.ok(true, 'audit log and tickets cannot be deleted, even by superuser');

-- ================= Gate 3: answers in exact order, branches, filing blocked when missing
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select public.create_filing((select id from public.tickets where ticket_id='100001'), 'claim');
select public.create_filing((select id from public.tickets where ticket_id='100001'), 'limits');

select t.ok((select string_agg(x->>'label', '|' order by (x->>'n')::int) from public.filing_queue q, jsonb_array_elements(q.answers) x
             where q.ticket_id='100001' and q.kind='claim')
  = 'ORDER #|Line #|MATERIAL|RIGID PRODUCTS|QTY|COST|SHIPPING COST|ISSUE|SHIPPING METHOD|TRACKING NUMBER', 'claim answers in official order');
select t.ok((select string_agg(x->>'label', '|' order by (x->>'n')::int) from public.filing_queue q, jsonb_array_elements(q.answers) x
             where q.ticket_id='100001' and q.kind='limits')
  = 'ORDER #|POINT OF CONTACT|RESOLUTION|REPRINT / REFUND VALUE|SHIPPING COST|MATERIAL|RIGID PRODUCTS|PROBLEM|FAULT|APPROVAL', 'LIMITS answers in official order');

-- claims stay NEEDS REVIEW until eligibility confirmed (FedEx not assumed from internal fault text)
select t.ok((select status from public.filing_queue where ticket_id='100001' and kind='claim') = 'NEEDS REVIEW', 'claim needs eligibility confirmation');
select t.ok((select status from public.filing_queue where ticket_id='100001' and kind='limits') = 'INCOMPLETE', 'LIMITS incomplete with missing answers');
select t.ok((select x->>'value' from public.filing_queue q, jsonb_array_elements(q.answers) x where q.ticket_id='100001' and q.kind='limits' and x->>'label'='FAULT') is null, 'FAULT is not inferred from internal text');
select t.ok((select x->>'value' from public.filing_queue q, jsonb_array_elements(q.answers) x where q.ticket_id='100001' and q.kind='limits' and x->>'label'='APPROVAL') is null, 'APPROVAL ME never auto-selected');

-- product/catalog rules
select t.expect_error($$select public.update_record('filing', (select id from public.filing_queue where ticket_id='100001' and kind='claim'), 1, '{"products":["13OZ"]}')$$, 'VALIDATION:%not a RIGID product%');
select public.update_record('filing', (select id from public.filing_queue where ticket_id='100001' and kind='claim'), 1,
  '{"products":"FOAMCORE","line_numbers":"1","affected_qty":"1","claim_issue":"LATE","shipping_methods":["OVERNIGHT"],"claim_eligibility":"CONFIRMED"}');
select t.expect_error($$select public.update_record('filing', (select id from public.filing_queue where ticket_id='100001' and kind='claim'), 2, '{"problem":"LATE"}')$$, 'VALIDATION:%not part of the CLAIM form%');

select t.ok((select status from public.filing_queue where ticket_id='100001' and kind='claim') = 'READY TO FILE', 'claim ready when all 10 present + eligibility');
select t.ok((select x->>'value' from public.filing_queue q, jsonb_array_elements(q.answers) x where q.ticket_id='100001' and q.kind='claim' and x->>'label'='COST') = '70.00', 'COST = product cost');
select t.ok((select x->>'value' from public.filing_queue q, jsonb_array_elements(q.answers) x where q.ticket_id='100001' and q.kind='claim' and x->>'label'='SHIPPING COST') = '22.24', 'SHIPPING COST = actual cost, separate');

-- DISCOUNT/CREDIT branch swaps questions 4 and 5
select public.update_record('filing', (select id from public.filing_queue where ticket_id='100001' and kind='limits'), 1,
  '{"limits_resolution":"DISCOUNT/CREDIT"}');
select t.ok((select string_agg(x->>'label', '|' order by (x->>'n')::int) from public.filing_queue q, jsonb_array_elements(q.answers) x
             where q.ticket_id='100001' and q.kind='limits' and (x->>'n')::int in (4,5)) = 'DISCOUNT VALUE|TOTAL ORDER VALUE', 'DISCOUNT/CREDIT pricing branch');

-- missing fields block filing
select t.expect_error($$select public.mark_filed((select id from public.filing_queue where ticket_id='100001' and kind='limits'), 2, '[]'::jsonb, true)$$, 'CONFLICT:%INCOMPLETE%');
select t.ok(true, 'incomplete filing cannot be marked filed');

-- ================= Gate 4: closing != filed; confirmation; snapshot; reopen
select t.ok((select ticket_status from public.tickets where ticket_id='100001') = 'Closed'
        and (select review_state from public.filings f join public.tickets k on k.id=f.ticket_uuid where k.ticket_id='100001' and kind='claim') = 'ACTIVE',
        'closed ticket does not imply filed');

insert into t.ctx select 'claim_answers', (select jsonb_agg(jsonb_build_object('label', x->>'label','value', x->>'value') order by (x->>'n')::int)::text
  from public.filing_queue q, jsonb_array_elements(q.answers) x where q.ticket_id='100001' and q.kind='claim');

select t.expect_error($$select public.mark_filed((select id from public.filing_queue where ticket_id='100001' and kind='claim'), 2, (select v::jsonb from t.ctx where k='claim_answers'), false)$$, 'CONFIRMATION_REQUIRED:%');
select t.expect_error($$select public.mark_filed((select id from public.filing_queue where ticket_id='100001' and kind='claim'), 2, '[{"label":"x","value":"y"}]'::jsonb, true)$$, 'STALE_VERSION:%answers changed%');
select public.mark_filed((select id from public.filing_queue where ticket_id='100001' and kind='claim'), 2, (select v::jsonb from t.ctx where k='claim_answers'), true);
select t.ok((select status from public.filing_queue where ticket_id='100001' and kind='claim') = 'FILED', 'claim filed after explicit confirmation');
select t.ok((select status from public.filing_queue where ticket_id='100001' and kind='limits') <> 'FILED', 'filing one form does not change the other');
select t.ok((select count(*) from public.filing_snapshots) = 1, 'immutable snapshot stored');
reset role;
select t.expect_error($$update public.filing_snapshots set answers = '[]'$$, 'IMMUTABLE:%');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.expect_error($$select public.set_filing_state((select id from public.filing_queue where ticket_id='100001' and kind='claim'), 3, 'ACTIVE', true, '')$$, 'VALIDATION:%reason%');
select public.set_filing_state((select id from public.filing_queue where ticket_id='100001' and kind='claim'), 3, 'ACTIVE', true, 'Filed under wrong line');
select t.ok((select status from public.filing_queue where ticket_id='100001' and kind='claim') = 'READY TO FILE', 'reopened');
select t.ok((select count(*) from public.filing_snapshots) = 1, 'snapshot preserved after reopen');
select t.ok(exists(select 1 from public.audit_log where action = 'reopen'), 'reopen audited');

-- ================= Undo via reversal
select public.update_record('ticket', (select id from public.tickets where ticket_id='100002'), 2, '{"issue":"Wrong size"}');
select public.revert_audit((select max(id) from public.audit_log where record_key='100002' and action='update'), true);
select t.ok((select issue from public.tickets where ticket_id='100002') is null, 'undo restores previous value');
select t.ok((select count(*) from public.audit_log where reverts_audit_id is not null) = 1, 'undo recorded as new audited change');

-- ================= Notes append-only
select public.append_note((select id from public.tickets where ticket_id='100001'), 'Customer called back.');
select t.expect_error($$update public.ticket_notes set body='x'$$, '%permission denied%');

-- ================= Bulk edit is all-or-nothing
select t.expect_error($$select public.bulk_update(jsonb_build_array(
   jsonb_build_object('entity','ticket','id',(select id from public.tickets where ticket_id='100002'),'expected_version',(select version from public.tickets where ticket_id='100002'),'changes',jsonb_build_object('last_action','Bulk A')),
   jsonb_build_object('entity','ticket','id',(select id from public.tickets where ticket_id='100001'),'expected_version',1,'changes',jsonb_build_object('last_action','Bulk A'))), 'test')$$, 'STALE_VERSION:%');
select t.ok((select last_action from public.tickets where ticket_id='100002') is null, 'failed bulk edit changes nothing');

-- ================= Idempotency
select public.append_note((select id from public.tickets where ticket_id='100002'), 'Once', 'idem-1');
select public.append_note((select id from public.tickets where ticket_id='100002'), 'Once', 'idem-1');
select t.ok((select count(*) from public.ticket_notes n join public.tickets k on k.id=n.ticket_uuid where k.ticket_id='100002') = 1, 'idempotency key prevents duplicate writes');

-- ================= AI actions: service role only, preview/commit, order mismatch stops
select t.expect_error($$select public.ai_lookup_ticket(gen_random_uuid(), '100001')$$, '%permission denied%');
reset role;
insert into public.ai_clients(id, name, key_hash, scopes) values
  ('00000000-0000-0000-0000-0000000000c1', 'Claude', 'hash-claude', array['read','tickets:write']);
set role service_role;
select t.ok((public.ai_lookup_ticket('00000000-0000-0000-0000-0000000000c1', '100001')->>'found')::boolean, 'AI lookup works');
select t.expect_error($$select public.ai_preview_patch('00000000-0000-0000-0000-0000000000c1','100002','999','{"issue":"x"}','email',1)$$, 'CONFLICT:%does not match%');
select t.expect_error($$select public.ai_preview_patch('00000000-0000-0000-0000-0000000000c1','100002','000000000001','{"issue":"x"}','',1)$$, 'VALIDATION:%evidence%');
insert into t.ctx select 'prev', (public.ai_preview_patch('00000000-0000-0000-0000-0000000000c1','100002','000000000001',
   '{"issue":"Banner arrived torn","material_type":"RIGID","customer_contact":""}'::jsonb, 'Customer email 12/9', (select version from public.tickets where ticket_id='100002'))->>'preview_id');
select t.ok((select changes ? 'issue' and not changes ? 'material_type' and not changes ? 'customer_contact' from public.ai_previews), 'preview: fills only; known value conflict & blank excluded');
select t.expect_error($$select public.ai_preview_patch('00000000-0000-0000-0000-0000000000c1','100002',null,'{"issue":"x"}','email',(select version from public.tickets where ticket_id='100002'))$$, 'VALIDATION:%order_number is required%');
select t.ok(true, 'order number mandatory when ticket has one');
select t.expect_error($$select public.ai_commit_patch('00000000-0000-0000-0000-0000000000c1', (select v::uuid from t.ctx where k='prev'), 'k0')$$, 'FORBIDDEN:%not approved%');
select t.ok(true, 'unapproved preview cannot be committed');
reset role;
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a3');
select t.expect_error($$select public.review_ai_preview((select v::uuid from t.ctx where k='prev'), true, true)$$, 'FORBIDDEN:%');
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select public.review_ai_preview((select v::uuid from t.ctx where k='prev'), true, true);
reset role;
set role service_role;
select public.ai_commit_patch('00000000-0000-0000-0000-0000000000c1', (select v::uuid from t.ctx where k='prev'), 'k1');
select t.ok((public.ai_commit_patch('00000000-0000-0000-0000-0000000000c1', (select v::uuid from t.ctx where k='prev'), 'k1')->>'duplicate')::boolean, 'duplicate commit returns original result, no second write');
select t.expect_error($$select public.ai_commit_patch('00000000-0000-0000-0000-0000000000c1', (select v::uuid from t.ctx where k='prev'), 'k2')$$, 'CONFLICT:%COMMITTED%');
select t.ok((select issue from public.tickets where ticket_id='100002') = 'Banner arrived torn', 'AI commit saved');
select t.ok((select material_type from public.tickets where ticket_id='100002') = 'BANNER', 'AI did not overwrite known value');
select t.ok((select actor_label from public.audit_log where source='ai' limit 1) = 'AI: Claude', 'AI change audited with client name');
select t.expect_error($$select public.ai_preview_patch('00000000-0000-0000-0000-0000000000c1','100001',null,'{"problem":"LATE"}','x',1,(select id from public.filings where kind='limits'))$$, 'FORBIDDEN:%filings:write%');
select t.ok(true, 'AI needs separate permission for filing answers');
reset role;


-- ================= Import lock: unconfigured = locked; development never takes files; fixtures are server-generated
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a2');
select t.expect_error($$select public.import_begin('SYNTHETIC_test.xlsx','commit','{}')$$, 'FORBIDDEN:%');
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.expect_error($$select public.import_begin('SYNTHETIC_test.xlsx','commit','{}')$$, 'FORBIDDEN:%no environment configured%');
select t.expect_error($$select public.set_setting('import_authorized','true'::jsonb)$$, 'FORBIDDEN:%unconfigured%');
select t.expect_error($$select public.generate_synthetic_fixtures(3)$$, 'FORBIDDEN:%development%');
select t.ok(true, 'unconfigured project: imports, authorization and fixtures all locked; file names irrelevant');
reset role;
insert into private.deployment(environment) values ('development');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select t.expect_error($$select public.import_begin('fictional.xlsx','commit','{}')$$, 'FORBIDDEN:%development%');
select t.expect_error($$select public.set_setting('import_authorized','true'::jsonb)$$, 'FORBIDDEN:%');
select t.ok(true, 'development: no file can be committed, even with fictional-looking content');
select public.import_begin('My Real Customers.xlsx','dry_run','{"master":5}', '{"issues":[{"ticket":"123","message":"Real Person"}]}');
select t.ok((select source_file not like '%Real%' and report::text not like '%Real Person%' from public.import_batches order by created_at desc limit 1), 'dry-run in development stores counts only');
select t.expect_error($$select public.create_ticket('123456','0009000001','{}')$$, 'VALIDATION:%fictional ticket%');
select t.expect_error($$select public.create_ticket('900500','12345678','{}')$$, 'VALIDATION:%fictional order%');
select t.expect_error($$select public.create_ticket('900501','0009000501','{"customer_contact":"Jane Smith"}')$$, 'VALIDATION:%fictional customer%');
select t.ok(true, 'development rejects non-fictional identifiers and names on every write path');
insert into t.ctx select 'fx', public.generate_synthetic_fixtures(5)::text;
select t.ok(((select v::jsonb from t.ctx where k='fx')->>'created')::int = 5, 'server-generated fixtures created through the import path');
select t.ok((select count(*) from public.raw_source_rows where source_file = 'server-generated fictional fixtures') = 5, 'fixture source rows archived');
select t.ok((select count(*) from public.filings f join public.tickets k on k.id=f.ticket_uuid where k.ticket_id between '910000' and '910004' and f.review_state='FILED') = 2, 'fixture filing history kept');
select t.ok((select filed_at is null from public.filings f join public.tickets k on k.id=f.ticket_uuid where k.ticket_id='910000'), 'unknown filed date not fabricated');
select t.ok((select count(*) from public.field_conflicts where ticket_id='910000') = 1, 'fixture review rows kept');
reset role;
delete from private.deployment;

-- ================= Production import (authorized): validation never saves invalid/zero values, never merges
reset role;
insert into private.deployment(environment) values ('production');
set role authenticated;
select t.as_user('00000000-0000-0000-0000-0000000000a1');
select public.set_setting('import_authorized','true'::jsonb);
insert into t.ctx select 'pbatch', public.import_begin('prod_test.xlsx','commit','{}')::text;
select public.import_records((select v::uuid from t.ctx where k='pbatch'), '[
  {"ticket_id":"200001","order_number":"0000777","fields":{"material_type":"BANNER","customer_shipping":"0","order_total":"12,50"},
   "filings":[{"kind":"limits","fields":{"products":["FOAMCORE"]}}]},
  {"ticket_id":"100001","order_number":"000000000001","fields":{"issue":"should not merge"}}]'::jsonb);
select t.ok((select customer_shipping is null and order_total is null and order_number = '0000777' from public.tickets where ticket_id='200001'), 'production import: leading zeros kept, zero/invalid money not saved');
select t.ok((select count(*) from public.field_conflicts where ticket_id='200001') = 3, 'production import: flagged values kept as review items');
select t.ok((select issue from public.tickets where ticket_id='100001') is distinct from 'should not merge', 'production import: existing ticket never merged');
select public.import_finish((select v::uuid from t.ctx where k='pbatch'), 'complete', '{}');
select public.set_setting('import_authorized','false'::jsonb);
reset role;
delete from private.deployment;

select 'ALL DATABASE TESTS PASSED' as result;
