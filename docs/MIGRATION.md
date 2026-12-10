# Historical data migration

1. **Dry run (no writes)** — Import / Export → choose `Signs365_Master_2026-12-10_v4_Materials.xlsx`. The app reads every sheet in the
   browser and compares to the baseline: 295 master rows, 262 closed, 139 LIMITS (6 filed), 48 open/unverified claims, 10 filed claims,
   2,985 Source Archive rows, 135 Field Review rows. It flags duplicate ticket IDs (never combined), IDs stored as numbers in Excel
   (leading-zero risk), unrecognized dates, non-plain or zero money, unmapped columns (kept as “other source fields”).
2. Optionally add the local app backup (`csrdesk-v1` JSON): audited local changes after the baseline are applied (never blanks);
   local test filings are excluded.
3. **Save dry-run report** (owner) — stored in Source Inventory.
4. **Authorization** — Settings → Record authorization (owner, production project only). File names never matter. The development project can never be authorized and accepts only fictional identifiers (ticket 900000–999999, order 0009xxxxxx, names starting “Test ”), enforced by database triggers.
5. **Commit** — uploads the original file to private storage, archives every row of every sheet, loads Field Review rows as open
   conflicts, then creates records. Invalid/zero values are kept as review items, not saved. Existing tickets are skipped, never merged.
6. Verify: Dashboard counts vs. baseline, Data Review, then export the workbook and compare.

Run on the **production** project, not dev.
