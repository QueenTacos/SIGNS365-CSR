# Verification report — 2026-12-10 (dev project `ndwlrlzxbrwguoehhcvn`)

Results below are from real runs on the dev project and the local test database (same migrations; function code hash-verified identical).

## 1. Repository visibility — **ACTION REQUIRED**
* `QueenTacos/signs365-csr` answers anonymous GitHub API requests (HTTP 200) → it is **public**. This session has no GitHub admin access, so the owner must switch it to private (Settings → General → Danger Zone).
* History: commits are mine only. Scanned for customer data, workbooks (.xlsx/.csv), backups, `.env`, keys/JWTs: **none found**.
  Exposed while public: the official FedEx Claims Microsoft Form link (from the spec), the dev project address, fictional test data.
  `.gitignore` blocks `*.xlsx`, `*.csv`, `data/`, `backups/`, `.env*`.

## 2. Dev project contents and isolation
* Organization `rochon.billing@gmail.com's Org` contains only this project; the game projects are in a different organization (State4641) the dev project has no connection to.
* Data: 31 tickets, all IDs 900101–900130 plus one order-only record, all customers “Test Customer NN”; 21 filings; 0 source rows; 0 import batches; 0 stored files. `import_authorized = false`.
* Users: one non-login synthetic seed account (inactive). No real logins yet.

## 3. Schema, migrations, RLS, advisors, tests
Migrations applied on dev (in order): `…000100_schema`, `…000150_reference_data`, `…000200_functions`, `…000300_security_views`, `…000400_import_admin`,
`…000500_storage`, `…000600_cron`, `…000700_hardening`, `…000800_cron_secret_check`, `…000900_service_role_grants`, `…001000_ai_approval`,
`…001100_backup_snapshot`, `…001110_backup_snapshot_access` (files in `supabase/migrations/`).

Storage: buckets `backups`, `source-files` — both private; policies: allowlisted read; owner-only insert to `source-files`; no update/delete.
Grants verified on dev: `anon` has 0 table grants and 0 executable functions; RLS enabled on every public table.

**Security advisor (dev, after fixes):**
| Level | Finding | Status |
|---|---|---|
| WARN | `pg_net` extension in `public` | Open — see §4 |
| WARN | Leaked-password protection disabled | Open — dashboard setting (Auth → Passwords); needs owner |
| WARN ×26 | Signed-in users can execute SECURITY DEFINER functions | Intentional: these are the audited write API; each checks allowlist role, version, validation |
| INFO ×3 | RLS on with no policy: `ai_clients`, `ai_previews`, `write_requests` | Intentional: no client access at all (server only) |

**Tests:** 58 database assertions pass (local Postgres 16), 13 unit tests pass (incl. backup restore round-trip), TypeScript check and production build pass.

## 4. `pg_net` warning
* Warning: Supabase lint 0014 “Extension in Public” — `pg_net` (used only by the backup scheduler to call the backup function) lives in `public`.
* Risk: low. Its functions are in schema `net`; `anon`/`authenticated` have no execute rights on them. The lint flags it because extension objects in an exposed schema could become callable if grants changed.
* Supported fix (Supabase docs: `pg_net` cannot be moved with `ALTER EXTENSION … SET SCHEMA`; drop and recreate):
  `drop extension if exists pg_net; create extension pg_net schema extensions;` — safe here (no pending requests; scheduler calls `net.http_post`, unchanged).
* Status: my attempt was **blocked by this session's safety check** (dropping an extension needs your explicit approval). New projects already install it in `extensions` (migration 0600).

## 5–7. AI hardening (deployed to dev)
* Order number is **mandatory** in `preview_patch` whenever the ticket has one; mismatch stops.
* **Server-side approval**: a preview can be committed only after a signed-in editor/owner approves it in CSR Desk → AI Activity (`review_ai_preview`, audited). The AI cannot approve. Approval refreshes a 30-minute window.
* Commit read-back: after the transaction, the gateway re-reads every changed field and compares values; returns `saved_values`, `verified`, and any `verification_mismatches`.

## 8. AI gateway test matrix (live, dev, temporary keys — all revoked afterwards)
| # | Test | Result |
|---|---|---|
| T01 | No key | 401 ✔ |
| T02 | Revoked key | 401 ✔ |
| T03 | Read-only key: lookup | 200 ✔ |
| T04 | Read-only key: preview | 403 “lacks tickets:write” ✔ |
| T05 | Preview without order # (ticket has one) | rejected ✔ |
| T06 | Wrong order # | rejected, nothing saved ✔ |
| T07 | Try to change `review_state` (filing status) | rejected “cannot be changed by AI” ✔ |
| T08 | Filing answers without `filings:write` | 403 ✔ |
| T09 | Valid preview (blank ignored, $0 refused) | preview created ✔ |
| T10 | Commit before approval | 403 “not approved” ✔ |
| T11 | Commit after in-app approval | saved; read-back `verified: true`, values match ✔ |
| T12 | Duplicate commit, same key | original result returned, `duplicate: true`, no second write ✔ |
| T13 | Re-commit with new key | rejected “already COMMITTED” ✔ |
| T14 | Approved preview, record edited by a person before commit | rejected STALE_VERSION, nothing saved ✔ |
| T15/16 | Call `mark_filed` via MCP / REST | unknown action / 404 ✔ |
Database check after tests: ticket 900104 has exactly the approved values (v3, one AI audit entry); ticket 900108 unchanged by the stale preview.

## 9. Backups
* Required sheets: Summary, Master Data, LIMITS, Claims, Filed, Closed Tickets, Notes, Order Lines, Shipments, Resolutions, Audit Log, Filing Snapshots, Source Archive, Field Review, Source Inventory, Backup Runs.
* **Consistent snapshot:** all sheets now come from one database statement (`backup_snapshot()`), not separate queries.
* **Retention:** dated filenames; scheduled uploads never overwrite (upsert off); no delete policy → older versions kept.
* **Restore test (automatic, every run):** download stored file → SHA-256 compare → read every cell back and compare with what was written → re-run the import mapping on the file and confirm every record, filing and note would be restored. Result saved in `backup_runs.verification`; a mismatch marks the run FAILED (red alert in the app). Same check passes in unit tests on the synthetic data.
* **First scheduled run:** due today 4:30 PM ET (V4). Not yet executed at the time of this report; result (filename, checksum, row counts, restore check) will be reported after it runs. A full restore into a separate empty database has not been done (would need a second project).

## 10. ChatGPT in your normal workflow
* ChatGPT can use CSR Desk from regular chats (not only a Custom GPT) as a **custom MCP app**: requires a ChatGPT **Business/Enterprise** workspace where an **admin enables developer mode** and publishes the app; write actions need those plans. ChatGPT supports **OAuth or no-auth** for these apps — **not static API keys**.
* Therefore: (a) your company ChatGPT workspace admin must approve/enable it, and (b) the gateway needs an **OAuth sign-in** (so ChatGPT acts as you, with your CSR Desk role). Not built yet. The same OAuth work also enables the claude.ai custom connector.
* Until then, the API-key path works only for a Custom GPT (ChatGPT) or Claude Code/Desktop. Nothing is connected.

## 11. Import lock
`import_authorized = false` on dev; real-data commit refuses any file not named `SYNTHETIC…` (tested). No real data imported.

## Blockers / needs you
1. Make the repo private (GitHub owner).
2. Approve the `pg_net` reinstall, or run the two SQL lines in Supabase SQL editor.
3. Create your login (then owner role) and turn off public sign-ups + on leaked-password protection.
4. Company decision on ChatGPT workspace app (admin, Business/Enterprise) → then I add OAuth.
5. Vercel, real import, AI activation: waiting for your explicit authorization.

# Appendix — schema inventory (generated from the tested database)

## Tables (public)

| Table | Columns | RLS | Read policy |
|---|---|---|---|
| affected_lines | id, ticket_uuid, order_line_id, affected_qty, notes, version, created_at, updated_at, updated_by | on (forced) | affected_lines_read: ( SELECT private.can_read() AS can_read) |
| ai_clients | id, name, key_hash, scopes, active, created_at, last_used_at | on (forced) | none (no client access) |
| ai_previews | id, client_id, entity, entity_id, record_key, expected_version, changes, before, evidence, status, created_at, expires_at, committed_at, result, approved_at, approved_by, approved_by_label | on (forced) | none (no client access) |
| app_settings | key, value, updated_at, updated_by | on (forced) | app_settings_read: ( SELECT private.can_read() AS can_read) |
| app_users | user_id, email, display_name, role, active, created_at | on (forced) | app_users_read: ((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_owner() AS is_owner)) |
| audit_log | id, at, actor, actor_label, source, entity, entity_id, record_key, action, reason, before, after, idempotency_key, reverts_audit_id | on (forced) | audit_log_read: ( SELECT private.can_read() AS can_read) |
| backup_runs | id, run_date, version_label, kind, status, file_path, bytes, sha256, row_counts, error, started_at, finished_at, verification | on (forced) | backup_runs_read: ( SELECT private.can_read() AS can_read) |
| field_conflicts | id, batch_id, ticket_id, order_number, field, selected_value, alternatives, status, resolution, resolved_at, resolved_by | on (forced) | field_conflicts_read: ( SELECT private.can_read() AS can_read) |
| field_defs | entity, field, label, ftype, list_name, kinds, sort_order, editable | on (forced) | field_defs_read: ( SELECT private.can_read() AS can_read) |
| filing_snapshots | id, filing_id, ticket_uuid, kind, answers, filed_at, filed_by, filed_by_label, source | on (forced) | filing_snapshots_read: ( SELECT private.can_read() AS can_read) |
| filings | id, ticket_uuid, kind, seq, review_state, legacy_status, claim_eligibility, material_type, products, custom_product, line_numbers, affected_qty, product_cost, actual_shipping_cost, claim_issue, claim_issue_other, shipping_methods, tracking_number, point_of_contact, limits_resolution, reprint_refund_value, limits_shipping_cost, discount_value, total_order_value, problem, fault, approval, approval_initials, claim_number, filed_at, filed_by, filed_by_label, version, created_at, created_by, updated_at, updated_by | on (forced) | filings_read: ( SELECT private.can_read() AS can_read) |
| import_batches | id, source_file, mode, status, counts, report, storage_path, created_at, created_by | on (forced) | import_batches_read: ( SELECT private.can_read() AS can_read) |
| material_types | code, form_label, sort_order | on (forced) | material_types_read: ( SELECT private.can_read() AS can_read) |
| option_lists | list_name, value, sort_order | on (forced) | option_lists_read: ( SELECT private.can_read() AS can_read) |
| order_lines | id, order_number, line_number, description, size, quantity, billable_sqft, billable_sqin, unit_price, line_total, version, created_at, updated_at, updated_by | on (forced) | order_lines_read: ( SELECT private.can_read() AS can_read) |
| orders | id, order_number, created_at | on (forced) | orders_read: ( SELECT private.can_read() AS can_read) |
| product_catalog | material_type, product, sort_order, requires_description | on (forced) | product_catalog_read: ( SELECT private.can_read() AS can_read) |
| raw_source_rows | id, batch_id, source_file, sheet, row_number, ticket_id, order_number, data | on (forced) | raw_source_rows_read: ( SELECT private.can_read() AS can_read) |
| resolutions | id, ticket_uuid, resolution_type, status, amount, shipping_waived, decided_by, decided_on, notes, version, created_at, updated_at, updated_by | on (forced) | resolutions_read: ( SELECT private.can_read() AS can_read) |
| shipments | id, order_number, ticket_uuid, tracking_number, carrier, service, is_call_tag, ship_date, actual_cost, customer_charge, notes, version, created_at, updated_at, updated_by | on (forced) | shipments_read: ( SELECT private.can_read() AS can_read) |
| ticket_notes | id, ticket_uuid, body, created_at, created_by, author_label, source | on (forced) | ticket_notes_read: ( SELECT private.can_read() AS can_read) |
| tickets | id, ticket_id, record_key, order_number, customer_contact, opened_on, opened_time, opened_tz, ticket_status, closed_on, material_type, material, line_size_qty, issue, fault, resolution, reprint_order, delivery, order_subtotal, customer_shipping, order_total, shipping_waiver, limits_value, affected_product_cost, actual_shipping_cost, original_tracking, shipping_methods, order_url, point_of_contact, claim_number, last_action, legacy_status, source, extra, version, created_at, created_by, updated_at, updated_by | on (forced) | tickets_read: ( SELECT private.can_read() AS can_read) |
| write_requests | idempotency_key, actor, result, created_at | on (forced) | none (no client access) |

## Views

- filing_queue (security_invoker)
- ticket_overview (security_invoker)

## Functions callable by signed-in users (all check role internally)

- add_allowed_user(p_email text, p_role app_role)
- append_note(p_ticket uuid, p_body text, p_idem text)
- backup_snapshot_for_user()
- bulk_update(p_items jsonb, p_reason text, p_idem text)
- create_ai_client(p_name text, p_scopes text[])
- create_filing(p_ticket uuid, p_kind filing_kind, p_idem text)
- create_subrecord(p_entity text, p_parent jsonb, p_fields jsonb, p_confirm_zero text[], p_idem text)
- create_ticket(p_ticket_id text, p_order_number text, p_fields jsonb, p_confirm_zero text[], p_idem text)
- filing_answers(f filings, t tickets)
- filing_status(f filings, t tickets)
- import_begin(p_source_file text, p_mode text, p_counts jsonb, p_report jsonb)
- import_conflicts(p_batch uuid, p_rows jsonb)
- import_finish(p_batch uuid, p_status text, p_report jsonb)
- import_raw_rows(p_batch uuid, p_rows jsonb)
- import_records(p_batch uuid, p_records jsonb)
- list_ai_clients()
- list_ai_previews(p_limit integer)
- mark_filed(p_filing uuid, p_expected_version integer, p_displayed_answers jsonb, p_confirm boolean, p_idem text)
- my_role()
- resolve_conflict(p_conflict bigint, p_resolution text)
- revert_audit(p_audit_id bigint, p_confirm boolean, p_reason text)
- review_ai_preview(p_preview uuid, p_approve boolean, p_confirm boolean)
- set_ai_client(p_id uuid, p_active boolean, p_scopes text[])
- set_filing_state(p_filing uuid, p_expected_version integer, p_state text, p_confirm boolean, p_reason text)
- set_setting(p_key text, p_value jsonb)
- set_user_access(p_user uuid, p_role app_role, p_active boolean)
- update_record(p_entity text, p_id uuid, p_expected_version integer, p_changes jsonb, p_clear text[], p_confirm_zero text[], p_reason text, p_idem text)

## Functions callable only by the server (service_role)

- ai_append_note(p_client uuid, p_ticket_id text, p_body text, p_idem text)
- ai_commit_patch(p_client uuid, p_preview_id uuid, p_idem text)
- ai_list_missing_fields(p_client uuid, p_kind text, p_limit integer)
- ai_lookup_ticket(p_client uuid, p_ticket_id text)
- ai_preview_patch(p_client uuid, p_ticket_id text, p_order_number text, p_field_changes jsonb, p_evidence text, p_expected_version integer, p_filing_id uuid, p_overwrite_fields text[])
- backup_snapshot()

---
# Update — 2026-12-10 13:56 ET

* **Backup scheduler**: paused 13:44 ET for the approved pg_net work; the pg_net transaction was **not executed** (Supabase's confirmation prompt went unanswered). On the owner's “resume only” instruction it was re-enabled at 13:56 ET:
  `csr-daily-backup-2030` (30 20 * * 1-5) and `csr-daily-backup-2130` (30 21 * * 1-5) both **active**. Today 21:30 UTC = **4:30 PM ET → Thursday V4**.
* **pg_net unchanged**: 0.20.4 in schema `public`; 27 stored responses intact; 0 pending; no archive table created.
* **On hold until V4 is verified** (approved, development only): pg_net remediation; migrations `…1250_environment_lock`, `…1260_storage_lock`,
  `…1300_full_snapshot_restore`, `…1400_cron_backup_monitoring`; deploy `db-snapshot`; redeploy `daily-backup` (`_attemptN` retries).
  These are tested locally (63 DB checks, 13 unit tests, restore 20/20 tables) but **not applied to dev**.
* Applied to dev today since the last report: `…1200_environment_guard` (dev project marked `development`; fictional-identifier guard verified live).
* V4 result: pending (scheduled check at 4:42 PM ET).

# Thursday V4 scheduled backup — actual result (checked 2026-12-10 4:42 PM ET)
* Status: **SUCCEEDED** (scheduled run, started 21:30:03 UTC = 4:30 PM ET, finished 21:30:05 UTC)
* File: `backups/2026/12/CSR_Desk_Backup_2026-12-10_V4.xlsx` — 352,889 bytes (storage object size matches)
* SHA-256: `561536dd4a0c6178dbb838ff3913d9f9ebf1d88061d2a25b5d8b3fb3114c67d3` (re-download checksum matched)
* Database snapshot time: 2026-12-10 21:30:03.784 UTC (all sheets from this one snapshot)
* Sheets (16) / data rows: Summary 13, Master Data 31, LIMITS 15, Claims 6, Filed 0, Closed Tickets 23, Notes 30, Order Lines 0,
  Shipments 0, Resolutions 0, Audit Log 139, Filing Snapshots 0, Source Archive 0, Field Review 1, Source Inventory 0, Backup Runs 0
* Restore verification: **ok** — 5,267 cells re-read and identical; re-import mapping would restore 31 records, 21 filings, 30 notes, 0 errors; no mismatches.
* Preserved: uploaded without overwrite; no delete policy on the bucket.
