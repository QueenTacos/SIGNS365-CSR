# Security model

* **Auth**: Supabase email/password. Turn OFF public sign-ups (Dashboard → Authentication → Sign In / Providers → Email →
  “Allow new users to sign up” off). Access also requires an active row in `app_users` (owner / editor / viewer).
* **RLS**: enabled and forced on every public table. Allowlisted users can read; nobody can write tables directly.
* **Writes**: only via `SECURITY DEFINER` RPCs that check the role, lock the row, check the version, validate, and audit.
  (Supabase's advisor lists these as “signed-in users can execute SECURITY DEFINER”; that is intentional.)
* **Immutable**: audit_log, ticket_notes, filing_snapshots, raw_source_rows; tickets and filings cannot be deleted (DB triggers).
* **Storage**: private buckets `backups` (server writes only) and `source-files` (owner uploads originals); no update/delete policies.
* **Secrets**: web app uses only the publishable key. Edge Functions use the platform-provided service key. The backup scheduler
  secret is generated inside Postgres and kept in Vault. AI keys are shown once; only SHA-256 hashes are stored.
* **AI**: service-role-only functions behind the `ai-gateway`; scopes `read`, `tickets:write`, `filings:write`; no filing actions, no SQL.
* **Known advisor items**: `pg_net` sits in `public` on the dev project (dropping/recreating needed a confirmation that was not given);
  the migration file installs it in `extensions` for new projects. A temporary test table `private.tmp_ai_test` remains on dev
  (its key is revoked); drop it when convenient.
