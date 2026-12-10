# Using CSR Desk from ChatGPT in your normal Signs365 workflow — options (no integration is active)

| Option | Where you use it | Account needed | Auth CSR Desk must support | Writes? | Notes |
|---|---|---|---|---|---|
| **A. ChatGPT app (custom MCP app, developer mode)** — recommended permanent path | Any regular ChatGPT chat in your workspace (pick the app from the tools menu) | **ChatGPT Business** (Standard seat $25/user/mo monthly or $20 annual; 2-seat minimum) or **Enterprise**; a workspace **admin/owner** must enable developer mode and publish the app | **OAuth** (or no-auth — not acceptable for this data) | Yes, on Business/Enterprise | Admin can review/limit actions; ChatGPT asks to confirm write actions. Uses the same `ai-gateway` MCP endpoint once OAuth is added. |
| B. Developer mode on Plus/Pro | Regular chats on a personal plan | Plus/Pro | OAuth | **Read-only** | Not enough for preview/commit. Personal account — not appropriate for company data unless approved. |
| C. Custom GPT with Actions | Only inside that GPT | Plus or higher | API key (works today) | Yes | Not your normal chats; temporary option only. |
| D. Copy/paste | Any chat | none | none | n/a | No live access. |

## What option A needs
1. **Company decision**: which ChatGPT workspace Signs365 uses (Business or Enterprise) and whether IT allows a custom app connected to CSR Desk. If you only have a personal plan, option A is not available.
2. **Workspace admin**: enable developer mode, create the app with the CSR Desk MCP URL, test, then publish to you (Enterprise can restrict by role).
3. **CSR Desk work (not started)**: add OAuth 2.1 sign-in to the gateway so ChatGPT acts **as you** with your CSR Desk role; token storage, expiry and revocation; per-user audit attribution (“ChatGPT on behalf of Jessica”).

## Security implications
* Data you look up through ChatGPT is sent to OpenAI under your workspace's terms (Business/Enterprise: not used for training by default). Company approval is still required for customer data.
* Writes stay protected by CSR Desk itself: preview only → you approve inside CSR Desk → commit; no filing actions; order check; audit + undo.
* OAuth means no shared secret pasted into ChatGPT; access ends when you revoke it in CSR Desk or the admin removes the app.
* Developer-mode apps are beta; OpenAI may change behavior or UI.

## Costs
* ChatGPT: Business Standard seat $25/user/month (monthly) or $20 (annual), minimum 2 seats — only if Signs365 doesn't already have a workspace. Enterprise: contract pricing.
* Supabase/Vercel: no extra cost for the integration itself.
