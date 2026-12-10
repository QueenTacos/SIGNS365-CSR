# Using CSR Desk from ChatGPT in your normal Signs365 workflow (checked against OpenAI docs, 2026-12-10)

Nothing is connected. No subscription has been started and OAuth has not been built.

## How it works now: Plugins → custom MCP server
OpenAI now calls these connections **plugins**. A plugin can contain an MCP server — CSR Desk's `ai-gateway` already speaks MCP.
In the current Plugins experience a custom MCP server is added directly from **Plugins** (no separate developer-mode switch first);
each server needs a risk-warning acknowledgment. Workspace permission name: **“Create plugins with MCPs.”**

| Option | Where it works | Plan | Who sets it up | Writes | Auth |
|---|---|---|---|---|---|
| **A. Workspace plugin (custom MCP server)** — recommended permanent path | Regular ChatGPT chats (web) for workspace members it is published to | **ChatGPT Business** (Standard $25/user/mo monthly, $20 annual, 2-seat minimum) or **Enterprise/Edu** | Business: only admins/owners create, test and publish. Enterprise/Edu: admins can grant selected members creation rights (RBAC); publishing stays with admins/owners | Yes — ChatGPT may ask for confirmation; some risky actions can be blocked | **OAuth** (with `offline_access` for refresh) |
| B. Personal plugin on Plus/Pro | Your own chats | Plus/Pro | You | Not confirmed by current docs (older docs: read/fetch only) | OAuth |
| C. Secure MCP Tunnel | Same as A | Business/Enterprise | Admin | Same as A | Lets ChatGPT reach a server that is not public; testing tunnels don't replace the public endpoint needed for submission |
| D. Custom GPT with Actions | Only inside that GPT | Plus or higher | You | Yes | API key (works today) — temporary only |

Limits from the docs: custom MCP connections are **web only** (not mobile); **deep research** uses read/fetch actions only;
**company knowledge** includes only apps with search/fetch tools.

## Requirements for option A
1. Signs365 decides which ChatGPT workspace you use (Business or Enterprise) and whether IT allows a CSR Desk plugin.
2. A workspace admin/owner grants “Create plugins with MCPs” (or creates it), tests, then publishes it to you.
3. CSR Desk work after approval (not started): OAuth 2.1 sign-in on the gateway so ChatGPT acts **as you** under your CSR Desk role;
   token expiry/revocation; audit entries “ChatGPT on behalf of <user>”. The same work enables the claude.ai connector.

## Security implications
* Data ChatGPT reads is processed by OpenAI under your workspace terms (Business/Enterprise: not used for training by default). Company approval is still required for customer data.
* OpenAI warns that untrusted MCP servers raise risks such as prompt injection; admins see risk warnings for write-capable apps.
* CSR Desk keeps its own controls regardless of ChatGPT: preview only → you approve inside CSR Desk → commit; no filing actions; order check; audit + undo; per-key/per-user revocation.
* OAuth avoids pasting a shared secret into ChatGPT.

## Costs
ChatGPT Business Standard: $25/user/month monthly or $20 annual (minimum 2 seats) if Signs365 has no workspace yet; Enterprise by contract.
No extra Supabase/Vercel cost for the integration itself.

Sources: help.openai.com/en/articles/12584461 (Connecting custom MCP servers in ChatGPT), developers.openai.com/plugins/deploy/connect-chatgpt, help.openai.com/en/articles/8792828 (ChatGPT Business), openai.com/business/chatgpt-pricing.
