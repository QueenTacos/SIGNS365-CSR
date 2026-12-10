# ChatGPT and Claude integration (restricted actions)

Both assistants call the same database through `https://<project>.supabase.co/functions/v1/ai-gateway`. Neither uses chat memory as
data; every answer comes from `lookup_ticket`. **Connect only after you have permission.** Start with a read-only key.

Create keys in CSR Desk → Settings → AI access (one per assistant). Keys look like `csrd_…`, are shown once, and can be revoked.

## Actions
| Action | Permission | Notes |
|---|---|---|
| `lookup_ticket(ticket_id)` | read | Master record + version, filings with official answers/status, notes, open conflicts |
| `list_missing_fields(kind?, limit?)` | read | Open INCOMPLETE / NEEDS REVIEW filings, oldest first |
| `preview_patch(ticket_id, order_number, field_changes, evidence, expected_version, filing_id?, overwrite_fields?)` | tickets:write (filings:write with filing_id) | Validates only. Stops if order ≠ ticket. Blank ignored; known values listed as conflicts unless approved in overwrite_fields |
| `commit_patch(approved_preview_id, idempotency_key)` | same as preview | Saves exactly the preview (30-min expiry, version-checked), returns saved record + `verified` read-back |
| `append_note(ticket_id, body, idempotency_key)` | tickets:write | Permanent note |

No action can mark a filing as filed, change filing status, delete anything, or run SQL. Every change is in AI Activity with Undo.

## ChatGPT (Custom GPT → Actions)
* Import schema from URL: `…/functions/v1/ai-gateway/openapi.json`
* Authentication: API key → Bearer → paste the ChatGPT key.
* Instructions: “Always call lookup_ticket first. Never guess values. Use preview_patch, show me the preview, and only call
  commit_patch after I say approve. Report the returned version.”

## Claude
* MCP endpoint: `…/functions/v1/ai-gateway/mcp` with header `Authorization: Bearer <Claude key>`
  (works in Claude Code / Claude Desktop via a remote MCP config with headers). claude.ai custom connectors require OAuth,
  which is not implemented yet.
