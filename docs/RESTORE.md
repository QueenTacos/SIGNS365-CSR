# Full database restoration procedure

Two independent backups run every workday (once the pending migration/function are approved and deployed):
* **Excel workbook** (4:30 PM) — human-readable, re-importable; cell-checked after upload.
* **Database snapshot** `db/YYYY/MM/CSR_Desk_DB_<date>_V<n>.json.gz` (4:35 PM) — every row of every table below, with
  per-table fingerprints (row count + MD5). This is the restore source.

Tables restored exactly (same IDs, timestamps, versions): tickets, orders, order_lines, affected_lines, shipments, resolutions,
filings, filing_snapshots, ticket_notes, raw_source_rows (historical source rows), field_conflicts, import_batches, audit_log,
backup_runs, app_settings, reference data (material_types, product_catalog, option_lists, field_defs), app_users (for users who exist).
Not restored by design: AI keys/previews (issue new keys), idempotency cache, Supabase Auth logins (re-invite the same emails first).

## Steps (owner, ~15 minutes)
1. **Create an empty Supabase project** (or use the damaged project only after Supabase support confirms it is empty). Never restore over live data — the function refuses if tickets or history exist.
2. **Apply all migrations** in `supabase/migrations/` in filename order (same versions as the snapshot's `schema_version`).
   Set the environment: `insert into private.deployment(environment) values ('production');` (or `development`).
3. **Re-create logins**: Authentication → Users → invite the same emails (so allowlist rows can be re-linked by user ID; otherwise add them again in Settings → Users).
4. **Download the snapshot** (Storage → backups → db/…) and check its SHA-256 against `snapshot_runs.sha256`.
5. **Restore** in SQL editor / psql as the database owner:
   `select private.restore_snapshot('<paste decompressed JSON>'::jsonb, 'RESTORE INTO EMPTY DATABASE');`
   For large files use psql: `\set snap `cat snapshot.json`` then `select private.restore_snapshot(:'snap'::jsonb, 'RESTORE INTO EMPTY DATABASE');`
6. **Result**: the function recomputes each table's fingerprint and returns `match: true` for every table; if anything differs it raises an error and **rolls back everything** (nothing half-restored).
7. Recreate Vault secrets + deploy functions (`supabase/config.notes.md`), issue new AI keys, run a manual backup, compare Dashboard counts.

## Tested
`scripts/test-restore.sh` (local Postgres 16): populated database (all tests + synthetic seed + order lines, shipments, resolutions,
affected lines, 250 source rows) → snapshot → fresh migrated database → restore → **all 20 tables matched** row-for-row
(audit_log 167/167, ticket_notes 33/33, raw_source_rows 250/250, filings 24/24, filing_snapshots 2/2, orders 27/27, …).
Immutability triggers are bypassed only inside the restore transaction and are active again afterwards.

## Point-in-time recovery
Supabase-managed daily backups/PITR depend on the Supabase plan (not available on Free). Recommended for production.
