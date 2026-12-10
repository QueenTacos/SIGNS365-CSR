#!/usr/bin/env bash
# Full database restore test: build a populated DB (all DB tests + synthetic seed), take a full snapshot,
# restore it into a second, freshly migrated empty DB and compare every table fingerprint.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=csrdesk_test ./scripts/test-db.sh > /tmp/restore_src.log 2>&1 || { tail -20 /tmp/restore_src.log; exit 1; }
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d csrdesk_test" > /dev/null <<'SQL'
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000b1','seed@example.test') on conflict do nothing;
insert into public.app_users(user_id,email,role) values ('00000000-0000-0000-0000-0000000000b1','seed@example.test','editor') on conflict do nothing;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', false);
\i supabase/seed/synthetic.sql
-- cover every table: order lines, affected lines, shipments, resolutions, source rows
select public.create_subrecord('order_line', jsonb_build_object('order_number','0009000001'), '{"line_number":"1","description":"13oz banner","quantity":"2","unit_price":"35.50","line_total":"71.00"}');
select public.create_subrecord('shipment', jsonb_build_object('order_number','0009000001','ticket_uuid',(select id from public.tickets where ticket_id='900101')), '{"tracking_number":"0077700000001","carrier":"FedEx","actual_cost":"22.24","customer_charge":"14.95"}');
select public.create_subrecord('resolution', jsonb_build_object('ticket_uuid',(select id from public.tickets where ticket_id='900101')), '{"resolution_type":"Refund","status":"OFFERED","amount":"70.00"}');
select public.create_subrecord('affected_line', jsonb_build_object('ticket_uuid',(select id from public.tickets where ticket_id='900101'),'order_line_id',(select id from public.order_lines limit 1)), '{"affected_qty":"1"}');
insert into public.raw_source_rows(source_file, sheet, row_number, ticket_id, order_number, data)
select 'SourceArchive_test.xlsx', 'Source Archive', g, '9001'||lpad((g%30+1)::text,2,'0'), '0009000001', jsonb_build_object('Note', 'fictional row '||g, 'Order', '0009000001')
from generate_series(1,250) g;
SQL
su postgres -c "psql -At -d csrdesk_test -c 'select public.full_snapshot()'" > /tmp/csr_snapshot.json
echo "snapshot bytes: $(wc -c < /tmp/csr_snapshot.json)"
DB=csrdesk_restore ./scripts/local-db-reset.sh > /dev/null
# Auth users are not part of the snapshot; recreate the same test logins in the target (as Supabase re-invite would).
su postgres -c "psql -q -d csrdesk_restore -c \"insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000a1','owner@example.test')\""
chmod 644 /tmp/csr_snapshot.json
su postgres -c "psql -At -v ON_ERROR_STOP=1 -d csrdesk_restore" <<'SQL'
\set snap `cat /tmp/csr_snapshot.json`
select key || ': ' || (value->>'restored') || '/' || (value->>'expected') || case when (value->>'match')::boolean then ' OK' else ' MISMATCH' end from jsonb_each(private.restore_snapshot(:'snap'::jsonb, 'RESTORE INTO EMPTY DATABASE')->'tables') order by key;
SQL
