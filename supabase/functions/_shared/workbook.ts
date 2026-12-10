// GENERATED from lib/workbook.ts by scripts/sync-shared.mjs — do not edit
// Builds the consolidated workbook (manual export and the scheduled daily backup use the same code).
import type { Cell, Sheets } from "./xlsx.ts";

export type BackupData = {
  fieldDefs: { entity: string; field: string; label: string; ftype: string; sort_order: number }[];
  tickets: Record<string, any>[];          // ticket_overview rows
  filings: Record<string, any>[];          // filing_queue rows
  notes: Record<string, any>[];
  orderLines: Record<string, any>[];
  shipments: Record<string, any>[];
  resolutions: Record<string, any>[];
  audit: Record<string, any>[];
  snapshots: Record<string, any>[];
  raw: Record<string, any>[];
  conflicts: Record<string, any>[];
  batches: Record<string, any>[];
  backupRuns?: Record<string, any>[];
  exportedAt: string;
  label: string;
};

const txt = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : String(v));
const num = (v: unknown): Cell => (v === null || v === undefined || v === "" ? null : Number(v));

function valueFor(ftype: string, v: unknown): Cell {
  if (ftype === "money" || ftype === "decimal" || ftype === "posint") return num(v);
  if (Array.isArray(v)) return v.join("; ");
  return txt(v);   // identifiers stay text
}

export function buildWorkbookSheets(d: BackupData): Sheets {
  const tdefs = d.fieldDefs.filter((f) => f.entity === "ticket").sort((a, b) => a.sort_order - b.sort_order);
  const fdefs = d.fieldDefs.filter((f) => f.entity === "filing").sort((a, b) => a.sort_order - b.sort_order);

  const masterHead = ["Ticket #", "Record Key", ...tdefs.map((f) => f.label), "LIMITS readiness", "Claims readiness",
    "Legacy Status", "Source", "Notes (count)", "Open conflicts", "Version", "Updated At", "Record ID"];
  const masterRow = (t: Record<string, any>): Cell[] => [
    txt(t.ticket_id), txt(t.record_key), ...tdefs.map((f) => valueFor(f.ftype, t[f.field])),
    txt(t.limits_status), txt(t.claim_status), txt(t.legacy_status), txt(t.source),
    num(t.note_count), num(t.open_conflicts), num(t.version), txt(t.updated_at), txt(t.id),
  ];

  const filingHead = () => [
    "Ticket #", "Record Key", "Type", "Original Order #", "Opened", "Filing #", "Status", "Review State", "Legacy Status",
    ...Array.from({ length: 10 }, (_, i) => `Q${i + 1}`), ...Array.from({ length: 10 }, (_, i) => `A${i + 1}`),
    ...fdefs.map((f) => `[${f.field}]`),
    "Filed At", "Filed By", "Version", "Filing ID",
  ];
  const filingRow = (f: Record<string, any>): Cell[] => {
    const ans: any[] = f.answers || [];
    return [
      txt(f.ticket_id), txt(f.record_key), f.kind === "claim" ? "CLAIM" : "LIMITS", txt(f.order_number), txt(f.opened_on), num(f.seq), txt(f.status), txt(f.review_state), txt(f.legacy_status),
      ...Array.from({ length: 10 }, (_, i) => txt(ans[i]?.label)), ...Array.from({ length: 10 }, (_, i) => txt(ans[i]?.value)),
      ...fdefs.map((fd) => valueFor(fd.ftype, f.raw?.[fd.field])),
      txt(f.filed_at), txt(f.filed_by_label), num(f.version), txt(f.id),
    ];
  };

  const limits = d.filings.filter((f) => f.kind === "limits");
  const claims = d.filings.filter((f) => f.kind === "claim");
  const filed = d.filings.filter((f) => f.status === "FILED");
  const closed = d.tickets.filter((t) => String(t.ticket_status || "").toLowerCase() === "closed");
  const tk = new Map(d.tickets.map((t) => [t.id, t.record_key]));

  const sheets: Sheets = {
    Summary: [
      ["Metric", "Value"],
      ["Backup", d.label],
      ["Exported at (UTC)", d.exportedAt],
      ["Master records", d.tickets.length],
      ["Closed tickets", closed.length],
      ["LIMITS filings", limits.length],
      ["LIMITS filed", limits.filter((f) => f.status === "FILED").length],
      ["Claims filings", claims.length],
      ["Claims filed", claims.filter((f) => f.status === "FILED").length],
      ["Notes", d.notes.length],
      ["Audit entries", d.audit.length],
      ["Filing snapshots", d.snapshots.length],
      ["Source archive rows", d.raw.length],
      ["Field review rows", d.conflicts.length],
    ],
    "Master Data": [masterHead, ...d.tickets.map(masterRow)],
    LIMITS: [filingHead(), ...limits.map(filingRow)],
    Claims: [filingHead(), ...claims.map(filingRow)],
    Filed: [filingHead(), ...filed.map(filingRow)],
    "Closed Tickets": [masterHead, ...closed.map(masterRow)],
    Notes: [["Ticket", "At", "Author", "Source", "Note"], ...d.notes.map((n) => [txt(tk.get(n.ticket_uuid)), txt(n.created_at), txt(n.author_label), txt(n.source), txt(n.body)])],
    "Order Lines": [["Order #", "Line #", "Description", "Size", "Quantity", "Billable SQFT", "Billable SQIN", "Unit Price", "Line Total", "ID"],
      ...d.orderLines.map((l) => [txt(l.order_number), txt(l.line_number), txt(l.description), txt(l.size), num(l.quantity), num(l.billable_sqft), num(l.billable_sqin), num(l.unit_price), num(l.line_total), txt(l.id)])],
    Shipments: [["Order #", "Ticket", "Tracking #", "Carrier", "Service", "Call tag", "Ship date", "Actual carrier cost", "Customer charge", "Notes", "ID"],
      ...d.shipments.map((s) => [txt(s.order_number), txt(tk.get(s.ticket_uuid)), txt(s.tracking_number), txt(s.carrier), txt(s.service), s.is_call_tag ? "YES" : "NO", txt(s.ship_date), num(s.actual_cost), num(s.customer_charge), txt(s.notes), txt(s.id)])],
    Resolutions: [["Ticket", "Type", "Status", "Amount", "Shipping waived", "Decided by", "Decided on", "Notes", "ID"],
      ...d.resolutions.map((r) => [txt(tk.get(r.ticket_uuid)), txt(r.resolution_type), txt(r.status), num(r.amount), num(r.shipping_waived), txt(r.decided_by), txt(r.decided_on), txt(r.notes), txt(r.id)])],
    "Audit Log": [["#", "At", "Actor", "Source", "Record", "Entity", "Action", "Reason", "Before", "After", "Reverts #"],
      ...d.audit.map((a) => [num(a.id), txt(a.at), txt(a.actor_label), txt(a.source), txt(a.record_key), txt(a.entity), txt(a.action), txt(a.reason), txt(a.before), txt(a.after), num(a.reverts_audit_id)])],
    "Filing Snapshots": [["Filed At", "Ticket", "Type", "Filed By", "Source", "Answers", "Filing ID"],
      ...d.snapshots.map((s) => [txt(s.filed_at), txt(tk.get(s.ticket_uuid)), txt(s.kind), txt(s.filed_by_label), txt(s.source), txt(s.answers), txt(s.filing_id)])],
    "Source Archive": [["Ticket #", "Original Order #", "Source File", "Sheet", "Row", "Original Field Values"],
      ...d.raw.map((r) => [txt(r.ticket_id), txt(r.order_number), txt(r.source_file), txt(r.sheet), num(r.row_number), txt(r.data)])],
    "Field Review": [["Ticket #", "Original Order #", "Field", "Selected Value", "Source Alternatives", "Status", "Resolution"],
      ...d.conflicts.map((c) => [txt(c.ticket_id), txt(c.order_number), txt(c.field), txt(c.selected_value), txt(c.alternatives), txt(c.status), txt(c.resolution)])],
    "Source Inventory": [["Batch", "Source File", "Mode", "Status", "Created", "Counts", "Storage Path"],
      ...d.batches.map((b) => [txt(b.id), txt(b.source_file), txt(b.mode), txt(b.status), txt(b.created_at), txt(b.counts), txt(b.storage_path)])],
  };
  if (d.backupRuns) {
    sheets["Backup Runs"] = [["Date", "Version", "Kind", "Status", "File", "Bytes", "SHA-256", "Error"],
      ...d.backupRuns.map((b) => [txt(b.run_date), txt(b.version_label), txt(b.kind), txt(b.status), txt(b.file_path), num(b.bytes), txt(b.sha256), txt(b.error)])];
  }
  return sheets;
}

export function rowCounts(s: Sheets): Record<string, number> {
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.max(0, v.length - 1)]));
}
