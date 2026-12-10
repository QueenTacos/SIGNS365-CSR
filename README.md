# CSR Desk

Private customer-service records app for Signs365 work: one database (Supabase) as the single source of truth for tickets,
LIMITS and FedEx Claims filing, notes, history and backups.

> **Data rule:** only fictional data until company authorization is recorded. Never commit customer data, workbooks or backups.

## What's here

| Path | What |
|---|---|
| `app/`, `components/`, `lib/` | Next.js (static export) + TypeScript web app. All data access goes through Supabase Auth + row-level security. |
| `supabase/migrations/` | Database schema, validation, audited write functions, RLS, storage, backup scheduler. |
| `supabase/functions/daily-backup` | Weekday 4:30 PM Eastern consolidated Excel backup (V1–V5), checksum-verified, private storage. |
| `supabase/functions/ai-gateway` | Restricted AI actions for ChatGPT (REST/OpenAPI) and Claude (MCP). See `docs/AI_INTEGRATION.md`. |
| `supabase/seed/synthetic.sql` | Fictional test records. |
| `supabase/tests/db_tests.sql` | Database acceptance tests (security, concurrency, filing rules, import, AI). |
| `test/` | Unit tests (xlsx round-trip, backup schedule, import dry run, suggestions). |
| `docs/` | Status vs. spec, security, migration, AI integration. |

## Run locally

```bash
npm ci
cp .env.example .env.local      # fill in the dev project URL + publishable key (public values)
npm run dev                     # http://localhost:3000
npm test                        # unit tests
npm run test:db                 # database tests on a local Postgres 16 (see scripts/)
npm run build                   # static site in out/
```

## Environments

* **Dev**: Supabase project `ndwlrlzxbrwguoehhcvn` (fictional data only).
* **Prod**: separate Supabase project, created after company approval; apply the same migrations in order.
* **Hosting**: Vercel, after company approval. Static build (`out/`), env vars `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. No server secrets are needed by the web app.

## Edge function shared code

`supabase/functions/_shared/*` is generated from `lib/` by `node scripts/sync-shared.mjs`. Run it after changing
`lib/xlsx.ts`, `lib/workbook.ts`, `lib/dates.ts` or `lib/gather.ts`, then redeploy `daily-backup`.
