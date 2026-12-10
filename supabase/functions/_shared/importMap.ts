// GENERATED from lib/importMap.ts by scripts/sync-shared.mjs — do not edit
// Historical import mapping + dry-run validation (pure, testable).
// Column names follow the master workbook / prototype. Unknown columns are preserved, never dropped.
import { excelSerialToLocal, type ReadSheets } from "./xlsx.ts";

export const BASELINE = {
  file: "Signs365_Master_2026-12-10_v4_Materials.xlsx",
  master: 295, closed: 262, limits: 139, limitsFiled: 6, claimsOutstanding: 48, claimsFiled: 10, sourceArchive: 2985, fieldReview: 135,
};

const TICKET_MAP: Record<string, string> = {
  "Original Order #": "order_number", "Customer / Contact": "customer_contact", "Ticket Status": "ticket_status",
  "Material Type": "material_type", "Material": "material", "Line / Size / Qty": "line_size_qty", "Issue": "issue",
  "Fault": "fault", "Resolution": "resolution", "Reprint Order": "reprint_order", "Delivery": "delivery",
  "Order Subtotal": "order_subtotal", "Customer Shipping": "customer_shipping", "Order Total": "order_total",
  "Shipping Waiver": "shipping_waiver", "LIMITS Value": "limits_value", "Affected Product Cost": "affected_product_cost",
  "Actual Shipping Cost": "actual_shipping_cost", "Original Tracking #": "original_tracking", "Shipping Method": "shipping_methods",
  "Order URL": "order_url", "Point of Contact": "point_of_contact", "Claim #": "claim_number", "Last Action": "last_action",
  "Closed": "closed_on",
  // CSR Desk backup/export headers (round-trip)
  "Closed (date)": "closed_on", "Fault (internal)": "fault", "Resolution (internal)": "resolution",
  "Customer Shipping (charged)": "customer_shipping", "LIMITS Value (legacy)": "limits_value",
  "Actual FedEx Shipping Cost": "actual_shipping_cost",
};
const CLAIM_MAP: Record<string, string> = {
  "Claim Line #": "line_numbers", "Affected QTY": "affected_qty", "Form Products": "products", "Custom Product": "custom_product",
  "Claim Issue": "claim_issue", "Claim Other Issue": "claim_issue_other", "Claim Eligibility": "claim_eligibility",
};
const LIMITS_MAP: Record<string, string> = {
  "LIMITS Resolution": "limits_resolution", "Reprint / Refund Value": "reprint_refund_value", "LIMITS Shipping Cost": "limits_shipping_cost",
  "Discount / Credit Value": "discount_value", "Affected Order Value": "total_order_value", "LIMITS Problem": "problem",
  "LIMITS Fault": "fault", "Approval": "approval", "Form Products": "products", "Custom Product": "custom_product",
};
const SPECIAL = new Set(["Record Key", "Opened (date)", "Opened (time)", "Legacy Status", "Notes (count)", "Open conflicts", "Version", "Updated At", "Record ID", "Ticket #", "Opened", "Notes", "Claim Status", "LIMITS Status", "Claim Filed At", "LIMITS Filed At", "_id", "_claim", "_limits", "Source", "LIMITS readiness", "Claims readiness"]);
const ID_COLS = new Set(["Ticket #", "Original Order #", "Original Tracking #"]);

export type ImportRecord = {
  ticket_id: string | null; order_number: string | null; fields: Record<string, unknown>; legacy_status: string | null;
  extra: Record<string, unknown>; notes: string[];
  filings: { kind: "claim" | "limits"; review_state: string; legacy_status: string | null; filed_at: string | null; fields: Record<string, unknown> }[];
};
export type RawRow = { source_file: string; sheet: string; row_number: number; ticket_id: string | null; order_number: string | null; data: Record<string, string> };
export type ConflictRow = { ticket_id: string | null; order_number: string | null; field: string; selected_value: string | null; alternatives: string | null };
export type Issue = { level: "error" | "warning"; sheet: string; row: number; ticket: string | null; message: string };

export type DryRun = {
  sourceFile: string; records: ImportRecord[]; raw: RawRow[]; conflicts: ConflictRow[]; issues: Issue[];
  counts: Record<string, number>; unmappedColumns: string[]; sheets: Record<string, number>;
};

function filingState(legacy: string | null, kind: "claim" | "limits"): string {
  const s = (legacy || "").trim().toLowerCase();
  if (!s) return "ACTIVE";
  if (s === "filed" || s === "filed in limits") return "FILED";
  if (s === "not applicable" || s === "n/a") return "NOT APPLICABLE";
  if (/review|verif|unverif|check/.test(s)) return "NEEDS REVIEW";
  return kind === "claim" ? "NEEDS REVIEW" : "ACTIVE";
}

function parseOpened(cell: { text: string; numeric: boolean } | undefined): { date: string | null; time: string | null; bad: boolean } {
  if (!cell || !cell.text.trim()) return { date: null, time: null, bad: false };
  if (cell.numeric && /^\d+(\.\d+)?$/.test(cell.text)) {
    const { date, time } = excelSerialToLocal(Number(cell.text));
    return { date, time, bad: false };
  }
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/.exec(cell.text.trim());
  if (m) return { date: m[1], time: m[2] || null, bad: false };
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*(AM|PM)?)?$/i.exec(cell.text.trim());
  if (us) {
    let time = us[4] || null;
    if (time && us[5]) {
      const [h, rest] = [Number(time.split(":")[0]), time.split(":").slice(1).join(":")];
      const hh = us[5].toUpperCase() === "PM" ? (h % 12) + 12 : h % 12;
      time = `${String(hh).padStart(2, "0")}:${rest}`;
    }
    return { date: `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`, time, bad: false };
  }
  return { date: null, time: null, bad: true };
}

const cleanMoney = (s: string) => s.trim();   // server validates; "$" and "," are rejected and flagged, never guessed

export function dryRunWorkbook(sourceFile: string, sheets: ReadSheets): DryRun {
  const issues: Issue[] = [], raw: RawRow[] = [], conflicts: ConflictRow[] = [], records: ImportRecord[] = [];
  const unmapped = new Set<string>();
  const sheetCounts: Record<string, number> = {};
  let backupFormat = false;
  const backupFilings = new Map<string, ImportRecord["filings"]>();
  const backupNotes = new Map<string, string[]>();

  for (const [name, rows] of Object.entries(sheets)) {
    const head = (rows[0] || []).map((c) => c.text.trim());
    sheetCounts[name] = Math.max(0, rows.length - 1);
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (!r.some((c) => c && c.text.trim())) { sheetCounts[name]--; continue; }
      const data: Record<string, string> = {};
      head.forEach((h, j) => { if (h && r[j] && r[j].text !== "") data[h] = r[j].text; });
      const tid = (data["Ticket #"] || "").trim() || null;
      const ord = (data["Original Order #"] || "").trim() || null;
      raw.push({ source_file: sourceFile, sheet: name, row_number: i + 1, ticket_id: tid, order_number: ord, data });
      head.forEach((h, j) => {
        if (ID_COLS.has(h) && r[j]?.numeric) issues.push({ level: "warning", sheet: name, row: i + 1, ticket: tid, message: `${h} is stored as a number in Excel (“${r[j].text}”) — check leading zeros against the source` });
      });
    }
  }

  // Field Review sheet -> field_conflicts (kept OPEN for review)
  const fr = sheets["Field Review"];
  if (fr) {
    const h = (fr[0] || []).map((c) => c.text.trim());
    const col = (n: string) => h.indexOf(n);
    for (let i = 1; i < fr.length; i++) {
      const r = fr[i] || [];
      if (!r.some((c) => c && c.text.trim())) continue;
      const g = (n: string) => (col(n) >= 0 ? r[col(n)]?.text?.trim() || null : null);
      const field = g("Field") || "unknown";
      conflicts.push({
        ticket_id: g("Ticket #"), order_number: g("Original Order #"),
        field: TICKET_MAP[field] || CLAIM_MAP[field] || LIMITS_MAP[field] || field,
        selected_value: g("Selected Value"), alternatives: g("Source Alternatives"),
      });
    }
  }

  const master = sheets["Master Data"];
  if (!master) {
    issues.push({ level: "error", sheet: "Master Data", row: 0, ticket: null, message: "No “Master Data” sheet found" });
  } else {
    const h = (master[0] || []).map((c) => c.text.trim());
    backupFormat = h.includes("Record Key");
    if (backupFormat) {
      for (const sheetName of ["LIMITS", "Claims"]) {
        const sh = sheets[sheetName]; if (!sh) continue;
        const fh = (sh[0] || []).map((c) => c.text.trim());
        for (let i = 1; i < sh.length; i++) {
          const r = sh[i] || []; const g = (n: string) => { const j = fh.indexOf(n); return j >= 0 ? r[j]?.text?.trim() || "" : ""; };
          if (!g("Record Key")) continue;
          const fields: Record<string, unknown> = {};
          fh.forEach((col, j) => {
            const m = /^\[(.+)\]$/.exec(col); const v = r[j]?.text?.trim();
            if (m && v) fields[m[1]] = m[1] === "products" || m[1] === "shipping_methods" ? v.split(";").map((x) => x.trim()).filter(Boolean) : v;
          });
          const kind = g("Type") === "CLAIM" ? "claim" : "limits";
          const state = g("Review State") || (g("Status") === "FILED" ? "FILED" : g("Status") === "NOT APPLICABLE" ? "NOT APPLICABLE" : "ACTIVE");
          const list = backupFilings.get(g("Record Key")) || [];
          list.push({ kind, review_state: state, legacy_status: g("Legacy Status") || null, filed_at: g("Filed At") || null, fields });
          backupFilings.set(g("Record Key"), list);
        }
      }
      const ns = sheets["Notes"];
      if (ns) for (let i = 1; i < ns.length; i++) {
        const r = ns[i] || []; const key = r[0]?.text?.trim(); const body = r[4]?.text;
        if (key && body) backupNotes.set(key, [...(backupNotes.get(key) || []), body]);
      }
    }
    for (const c of h) if (c && !TICKET_MAP[c] && !CLAIM_MAP[c] && !LIMITS_MAP[c] && !SPECIAL.has(c)) unmapped.add(c);
    const seen = new Map<string, number>();
    for (let i = 1; i < master.length; i++) {
      const r = master[i] || [];
      if (!r.some((c) => c && c.text.trim())) continue;
      const cell = (n: string) => { const j = h.indexOf(n); return j >= 0 ? r[j] : undefined; };
      const val = (n: string) => cell(n)?.text?.trim() || "";
      const tid = val("Ticket #") || null;
      const ord = val("Original Order #") || null;
      const rowNo = i + 1;
      if (tid && !/^\d+$/.test(tid)) issues.push({ level: "error", sheet: "Master Data", row: rowNo, ticket: tid, message: `Ticket # “${tid}” is not digits-only` });
      if (tid) {
        if (seen.has(tid)) issues.push({ level: "error", sheet: "Master Data", row: rowNo, ticket: tid, message: `Duplicate Ticket # (also row ${seen.get(tid)}) — rows will not be combined; second is skipped` });
        else seen.set(tid, rowNo);
      }
      const recKey = val("Record Key") || null;
      if (!tid && !ord) { issues.push({ level: "error", sheet: "Master Data", row: rowNo, ticket: null, message: "Row has neither Ticket # nor Order # — kept in Source Archive only" }); continue; }
      if (ord && !/^\d+$/.test(ord)) issues.push({ level: "warning", sheet: "Master Data", row: rowNo, ticket: tid, message: `Order # “${ord}” is not digits-only — will be flagged, not saved` });

      const fields: Record<string, unknown> = {};
      for (const [colName, f] of Object.entries(TICKET_MAP)) {
        const v = val(colName);
        if (!v || f === "order_number") continue;
        if (["order_subtotal", "customer_shipping", "order_total", "shipping_waiver", "limits_value", "affected_product_cost", "actual_shipping_cost"].includes(f)) {
          const c = cleanMoney(v);
          if (!/^\d+(\.\d{1,2})?$/.test(c)) issues.push({ level: "warning", sheet: "Master Data", row: rowNo, ticket: tid, message: `${colName} “${v}” is not a plain amount — will be flagged for review, not saved` });
          else if (Number(c) === 0) issues.push({ level: "warning", sheet: "Master Data", row: rowNo, ticket: tid, message: `${colName} is 0 — needs confirmation; saved as unknown until confirmed` });
          fields[f] = c;
        } else if (f === "closed_on") {
          const p = parseOpened(cell(colName));
          if (p.bad) issues.push({ level: "warning", sheet: "Master Data", row: rowNo, ticket: tid, message: `Closed date “${v}” not recognized` });
          else if (p.date) fields[f] = p.date;
        } else fields[f] = v;
      }
      const op = h.includes("Opened (date)")
        ? { date: val("Opened (date)") || null, time: val("Opened (time)") || null, bad: !!val("Opened (date)") && !/^\d{4}-\d{2}-\d{2}$/.test(val("Opened (date)")) }
        : parseOpened(cell("Opened"));
      if (op.bad) issues.push({ level: "warning", sheet: "Master Data", row: rowNo, ticket: tid, message: `Opened “${val("Opened")}” not recognized — left unknown` });
      if (op.date) fields.opened_on = op.date;
      if (op.time) fields.opened_time = op.time;

      const extra: Record<string, unknown> = { _source: { file: sourceFile, sheet: "Master Data", row: rowNo } };
      for (const c of unmapped) { const v = val(c); if (v) extra[c] = v; }

      const filings: ImportRecord["filings"] = [];
      const mk = (kind: "claim" | "limits", map: Record<string, string>, statusCol: string, filedCol: string, exclusive: string[]) => {
        const ff: Record<string, unknown> = {};
        let any = false;
        for (const [c, f] of Object.entries(map)) { const v = val(c); if (v) { ff[f] = f === "products" ? v.split(";").map((x) => x.trim()).filter(Boolean) : v; if (exclusive.includes(c)) any = true; } }
        const legacy = val(statusCol) || null;
        if (!legacy && !any) return;
        const state = filingState(legacy, kind);
        const filedAt = val(filedCol) || null;
        filings.push({ kind, review_state: state, legacy_status: legacy, filed_at: filedAt && /^\d{4}-\d{2}-\d{2}/.test(filedAt) ? filedAt : null, fields: ff });
      };
      if (!backupFormat) {
        mk("claim", CLAIM_MAP, "Claim Status", "Claim Filed At", Object.keys(CLAIM_MAP));
        mk("limits", LIMITS_MAP, "LIMITS Status", "LIMITS Filed At", Object.keys(LIMITS_MAP).filter((k) => !["Form Products", "Custom Product"].includes(k)));
      } else {
        filings.push(...(backupFilings.get(recKey || "") || []));
      }
      const notes = backupFormat ? backupNotes.get(recKey || "") || [] : val("Notes") ? [val("Notes")] : [];
      const legacy = backupFormat ? val("Legacy Status") || null : val("Ticket Status") || null;
      records.push({ ticket_id: tid, order_number: ord, fields, legacy_status: legacy, extra, notes, filings });
    }
  }

  const uniq = new Map<string, ImportRecord>();
  const final: ImportRecord[] = [];
  for (const r of records) {
    if (r.ticket_id) { if (uniq.has(r.ticket_id)) continue; uniq.set(r.ticket_id, r); }
    final.push(r);
  }

  const lim = final.flatMap((r) => r.filings.filter((f) => f.kind === "limits"));
  const clm = final.flatMap((r) => r.filings.filter((f) => f.kind === "claim"));
  const counts = {
    master: final.length,
    orderOnly: final.filter((r) => !r.ticket_id).length,
    closed: final.filter((r) => String(r.fields.ticket_status || "").toLowerCase() === "closed").length,
    limits: lim.length, limitsFiled: lim.filter((f) => f.review_state === "FILED").length,
    claimsOutstanding: clm.filter((f) => !["FILED", "NOT APPLICABLE"].includes(f.review_state)).length,
    claimsFiled: clm.filter((f) => f.review_state === "FILED").length,
    sourceArchive: sheetCounts["Source Archive"] ?? 0,
    fieldReview: conflicts.length,
    rawRows: raw.length,
  };
  return { sourceFile, records: final, raw, conflicts, issues, counts, unmappedColumns: [...unmapped], sheets: sheetCounts };
}

/** Local prototype backup (format csrdesk-v1): returns records in workbook shape + audited changes. Test filings are excluded. */
export function readLocalBackup(json: any): { rows: Record<string, unknown>[]; audit: any[]; excludedFilings: string[] } {
  if (json?.format !== "csrdesk-v1" || !Array.isArray(json?.state?.records)) throw new Error("Not a CSR Desk local backup (csrdesk-v1)");
  const audit: any[] = json.state.audit || [];
  const excluded: string[] = [];
  const testFiled = new Set(audit.filter((a) => a.reason === "User confirmed official submission").map((a) => `${a.record}|${Object.keys(a.after || {}).join(",")}`));
  const rows = json.state.records.map((r: any) => {
    const out = { ...r };
    for (const key of testFiled) {
      const [rec, keys] = key.split("|");
      if (rec !== r._id) continue;
      if (keys.includes("Claim Status")) { delete out["Claim Status"]; delete out["Claim Filed At"]; excluded.push(`${r._id} claim`); }
      if (keys.includes("LIMITS Status")) { delete out["LIMITS Status"]; delete out["LIMITS Filed At"]; excluded.push(`${r._id} LIMITS`); }
    }
    return out;
  });
  return { rows, audit, excludedFilings: excluded };
}

/** Changes made in the local app after the baseline (audited), to reconcile onto the workbook import. */
export function reconcileLocal(dry: DryRun, local: ReturnType<typeof readLocalBackup>) {
  const byTicket = new Map(dry.records.filter((r) => r.ticket_id).map((r) => [r.ticket_id!, r]));
  const applied: { ticket: string; field: string; from: unknown; to: unknown }[] = [];
  const skipped: { ticket: string; field: string; reason: string }[] = [];
  for (const a of local.audit) {
    if (a.reason === "User confirmed official submission") continue;
    const rec = byTicket.get(String(a.ticket || a.record));
    if (!rec) { skipped.push({ ticket: String(a.ticket || a.record), field: "*", reason: "ticket not in workbook" }); continue; }
    for (const [col, to] of Object.entries(a.after || {})) {
      const f = TICKET_MAP[col];
      if (!f || f === "order_number") { skipped.push({ ticket: rec.ticket_id!, field: col, reason: "not a master field (review manually)" }); continue; }
      if (to === null || to === undefined || String(to).trim() === "") { skipped.push({ ticket: rec.ticket_id!, field: col, reason: "blank never overwrites" }); continue; }
      applied.push({ ticket: rec.ticket_id!, field: f, from: rec.fields[f] ?? null, to });
      rec.fields[f] = Array.isArray(to) ? to : String(to);
    }
  }
  return { applied, skipped };
}
