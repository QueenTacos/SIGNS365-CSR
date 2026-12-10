# Implementation status vs. CSR Desk build spec (2026-12-10)

## Done and verified
* Private GitHub repo; Supabase **dev** project with all migrations applied (function code hash-verified identical to the locally tested build).
* Schema per spec: tickets, orders, order_lines, affected_lines, shipments, resolutions, filings (multiple per ticket, one category each,
  multiple products), filing_snapshots (immutable), ticket_notes (append-only), product catalog/option lists, import_batches,
  raw_source_rows, field_conflicts, audit_log (immutable), backup_runs, write idempotency, AI clients/previews.
* Text identifiers (leading zeros kept), exact-cents money, NULL = unknown, zero needs explicit confirmation, Detroit dates without
  invented times.
* Writes only through audited RPCs: optimistic concurrency (version), idempotency keys, blank never overwrites, explicit clears logged,
  duplicate ticket IDs rejected, shared orders allowed, order-only records get independent IDs, undo = new audited reversal.
* Official LIMITS and Claims answers computed in the database, in exact form order, with DISCOUNT/CREDIT branch, product/material
  rules, “Other” descriptions, approver initials. FAULT/APPROVAL never inferred. Claims need explicit eligibility confirmation.
* Mark as filed: explicit confirmation + checkbox, READY TO FILE only, rejects if answers changed since displayed, immutable snapshot,
  only the selected form changes, next-oldest navigation, audited reopen with reason. Closing a ticket never files anything.
* UI: Dashboard, Master Data (spreadsheet editing + bulk edit with per-record preview), Add Ticket (+ assisted entry from pasted text),
  LIMITS, Claims, Filed, Closed Tickets, Missing Data, Data Review (field conflicts + source archive), AI Activity, Import/Export
  (Excel + JSON export, backups list/download/run, import dry run + commit), Analytics, Settings (form links, holidays, import lock,
  users/roles, AI keys, official parameters).
* Security: RLS on every table, no anonymous grants or function access (verified on dev), allowlisted roles owner/editor/viewer,
  private storage buckets, no service key in browser or repo.
* Daily backup: pg_cron (20:30 + 21:30 UTC weekdays) → function acts only at 4:30 PM Detroit (EST/EDT-safe), skips holidays,
  once per day, uploads, re-downloads and verifies SHA-256, logs success/failure; app shows a red alert on failure or a missed run.
  Scheduler → function authentication verified on dev (secret kept in Vault, generated in-database).
* AI gateway verified on dev with a temporary synthetic key: lookup, order-mismatch stop, preview (blank ignored, known value not
  overwritten), commit, database read-back, audit attribution. Key revoked afterwards.
* Tests: 55 database assertions (local Postgres 16), 12 unit tests, type check, production build.

## Waiting on you / approvals
* Create your login in Supabase Auth (then I make you **owner**), and turn off public sign-ups.
* Vercel deployment (company approval).
* Real data import (company authorization → Settings → Record authorization).
* Connecting ChatGPT / Claude (explicit permission; start read-only).
* Official LIMITS Microsoft Form link (Settings).
* Production Supabase project (separate from dev).

## Not yet verified end-to-end
* First real scheduled backup file (runs today 4:30 PM ET on dev).
* In-browser UI against the live dev database (this build environment cannot reach supabase.co).

## Questions the spec leaves open (not enforced until you decide)
* Which shipping amount belongs in LIMITS “SHIPPING COST” (stored separately as `limits_shipping_cost`).
* Multi-material / multi-shipment / multiple affected lines filing practice (supported, not forced).
