// Restricted AI actions for ChatGPT (REST / OpenAPI "Actions") and Claude (MCP over HTTP).
// Auth: "Authorization: Bearer <CSR Desk AI key>" (created in Settings → AI access; only its SHA-256 is stored).
// Every action calls a narrowly scoped database function; there is no SQL access and no filing action.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id", "Cache-Control": "no-store" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });

async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function clientFor(req: Request): Promise<{ id: string; name: string; scopes: string[] } | null> {
  const key = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!/^csrd_[0-9a-f]{64}$/.test(key)) return null;
  const { data } = await admin.from("ai_clients").select("id, name, scopes, active").eq("key_hash", await sha256hex(key)).maybeSingle();
  return data && data.active ? data : null;
}

const TOOLS = [
  {
    name: "lookup_ticket",
    description: "Read one CSR Desk ticket by ticket ID: master record (with version), LIMITS/Claims filings with answers in official form order and status, notes and open data conflicts. Always call this first; the database — not chat memory — is the source of truth.",
    inputSchema: { type: "object", properties: { ticket_id: { type: "string", description: "Digits-only ticket ID, as text" } }, required: ["ticket_id"] },
  },
  {
    name: "list_missing_fields",
    description: "List open filings (INCOMPLETE or NEEDS REVIEW), oldest first, with the names of the answers still missing.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["claim", "limits"] }, limit: { type: "integer", minimum: 1, maximum: 200 } } },
  },
  {
    name: "preview_patch",
    description: "Validate proposed field updates for ONE ticket (or one of its filings) WITHOUT saving. Requires the ticket's current version (from lookup_ticket) and evidence quoting the source of each value. Blank values are ignored; known values are not overwritten unless listed in overwrite_fields; if order_number disagrees with the ticket the call stops. Show the returned preview to the user; they approve it in CSR Desk (AI Activity), then call commit_patch. Identifiers (order, tracking) must be strings to keep leading zeros. Money: plain numbers like 70.00 (no $).",
    inputSchema: {
      type: "object",
      properties: {
        ticket_id: { type: "string" },
        order_number: { type: "string", description: "Order number you believe belongs to this ticket (safety check)" },
        field_changes: { type: "object", description: "field name -> new value. Ticket fields e.g. customer_contact, issue, material_type, affected_product_cost, actual_shipping_cost, original_tracking, shipping_methods. Filing fields require filing_id." },
        evidence: { type: "string", description: "Where each value came from (quote or reference)" },
        expected_version: { type: "integer" },
        filing_id: { type: "string", description: "Only for LIMITS/Claims form answers (needs filings:write permission)" },
        overwrite_fields: { type: "array", items: { type: "string" }, description: "Fields whose existing values the user explicitly approved replacing" },
      },
      required: ["ticket_id", "field_changes", "evidence", "expected_version"],
    },
  },
  {
    name: "commit_patch",
    description: "Save a preview AFTER the user approved it inside CSR Desk (AI Activity page); unapproved previews are refused by the server. Requires preview_id and a unique idempotency_key (reuse the same key when retrying). Returns the new version and the saved values re-read from the database (verified=true only if every value matches).",
    inputSchema: { type: "object", properties: { approved_preview_id: { type: "string" }, idempotency_key: { type: "string" } }, required: ["approved_preview_id", "idempotency_key"] },
  },
  {
    name: "append_note",
    description: "Append a note to a ticket (notes are permanent and cannot be edited). Requires an idempotency_key.",
    inputSchema: { type: "object", properties: { ticket_id: { type: "string" }, body: { type: "string" }, idempotency_key: { type: "string" } }, required: ["ticket_id", "body", "idempotency_key"] },
  },
];

async function call(client: { id: string }, name: string, a: Record<string, any>) {
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(fn, args);
    if (error) {
      const m = /^([A-Z_]+):\s*(.*)$/s.exec(error.message);
      return { ok: false, error_code: m ? m[1] : "ERROR", error: m ? m[2] : error.message, saved: false };
    }
    return data;
  };
  switch (name) {
    case "lookup_ticket": return rpc("ai_lookup_ticket", { p_client: client.id, p_ticket_id: String(a.ticket_id ?? "") });
    case "list_missing_fields": return rpc("ai_list_missing_fields", { p_client: client.id, p_kind: a.kind ?? null, p_limit: a.limit ?? 50 });
    case "preview_patch":
      return rpc("ai_preview_patch", {
        p_client: client.id, p_ticket_id: String(a.ticket_id ?? ""), p_order_number: a.order_number == null ? null : String(a.order_number),
        p_field_changes: a.field_changes ?? {}, p_evidence: a.evidence ?? "", p_expected_version: a.expected_version,
        p_filing_id: a.filing_id ?? null, p_overwrite_fields: a.overwrite_fields ?? [],
      });
    case "commit_patch": {
      const r: any = await rpc("ai_commit_patch", { p_client: client.id, p_preview_id: a.approved_preview_id, p_idem: a.idempotency_key });
      if (r?.ok) {
        // Independent read-back after the transaction committed: compare every saved field value.
        const table = r.entity === "filing" ? "filings" : "tickets";
        const fields = Object.keys(r.changes || {});
        const { data } = await admin.from(table).select(["id", "version", ...fields].join(",")).eq("id", r.record?.id).maybeSingle();
        const same = (a: unknown, b: unknown) => (typeof a === "number" || typeof b === "number")
          ? Number(a) === Number(b) : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
        const mismatches = data ? fields.filter((f) => !same((data as any)[f], r.changes[f])) : fields;
        r.saved_values = data ? Object.fromEntries(fields.map((f) => [f, (data as any)[f]])) : null;
        r.verified = !!data && (data as any).version >= r.version && mismatches.length === 0;
        if (mismatches.length) r.verification_mismatches = mismatches;
        delete r.record;
      }
      return r;
    }
    case "append_note": return rpc("ai_append_note", { p_client: client.id, p_ticket_id: String(a.ticket_id ?? ""), p_body: a.body ?? "", p_idem: a.idempotency_key });
    default: return { ok: false, error: "Unknown action " + name };
  }
}

function openapi(base: string) {
  const op = (t: typeof TOOLS[number]) => ({
    post: {
      operationId: t.name, summary: t.description.slice(0, 300), description: t.description,
      requestBody: { required: true, content: { "application/json": { schema: t.inputSchema } } },
      responses: { "200": { description: "Result", content: { "application/json": { schema: { type: "object", additionalProperties: true } } } } },
    },
  });
  return {
    openapi: "3.1.0",
    info: { title: "CSR Desk restricted actions", version: "1.0.0", description: "Validated, audited actions on the CSR Desk database. No filing, no SQL." },
    servers: [{ url: base }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, schemas: {} },
    security: [{ bearer: [] }],
    paths: Object.fromEntries(TOOLS.map((t) => [`/${t.name}`, op(t)])),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const url = new URL(req.url);
  const route = url.pathname.replace(/^.*\/ai-gateway/, "") || "/";
  const base = `${URL_}/functions/v1/ai-gateway`;

  if (req.method === "GET" && route === "/openapi.json") return json(openapi(base));

  const client = await clientFor(req);
  if (!client) return json({ ok: false, error: "Invalid or revoked CSR Desk AI key" }, 401);

  // ---- MCP (Streamable HTTP, JSON responses)
  if (route === "/mcp") {
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    const msg = await req.json().catch(() => null);
    const reply = async (m: any) => {
      if (!m || typeof m !== "object") return { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
      const { id, method, params } = m;
      if (method === "initialize") return { jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "csr-desk", version: "1.0.0" }, instructions: "CSR Desk is the source of truth. Look up before updating; preview; the user approves the preview inside CSR Desk; then commit. You cannot mark filings as filed or change filing status." } };
      if (method === "notifications/initialized" || id === undefined) return null;
      if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
      if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      if (method === "tools/call") {
        const out: any = await call(client, params?.name, params?.arguments || {});
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 1) }], isError: out?.ok === false } };
      }
      return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
    };
    if (Array.isArray(msg)) {
      const out = (await Promise.all(msg.map(reply))).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202, headers });
    }
    const r = await reply(msg);
    return r ? json(r) : new Response(null, { status: 202, headers });
  }

  // ---- REST (ChatGPT Actions)
  const name = route.slice(1);
  if (req.method !== "POST" || !TOOLS.some((t) => t.name === name)) return json({ ok: false, error: "Unknown route" }, 404);
  const body = await req.json().catch(() => ({}));
  const out: any = await call(client, name, body || {});
  return json(out, out?.ok === false ? (out.error_code === "FORBIDDEN" ? 403 : out.error_code === "NOT_FOUND" ? 404 : 409) : 200);
});
