import { describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { buildXlsx, readXlsx } from "../lib/xlsx";
import { backupFileName, backupVersion, isBackupWindow, detroitParts } from "../lib/dates";
import { dryRunWorkbook, readLocalBackup, reconcileLocal } from "../lib/importMap";
import { extractFromText } from "../lib/paste";
import { suggestFault, suggestProducts, suggestResolution } from "../lib/suggest";
import { buildWorkbookSheets } from "../lib/workbook";

const parse = (s: string) => new DOMParser().parseFromString(s, "application/xml") as unknown as Document;

describe("xlsx", () => {
  it("round-trips text identifiers with leading zeros and numbers", async () => {
    const bytes = buildXlsx({ "Master Data": [["Ticket #", "Original Order #", "Cost"], ["100001", "000000000001", 70.5]] });
    const back = await readXlsx(bytes.buffer as ArrayBuffer, parse);
    expect(back["Master Data"][1][1]).toEqual({ text: "000000000001", numeric: false });
    expect(back["Master Data"][1][2]).toEqual({ text: "70.5", numeric: true });
  });
});

describe("backup schedule", () => {
  it("labels weekdays V1–V5", () => {
    expect(["Mon", "Tue", "Wed", "Thu", "Fri"].map(backupVersion)).toEqual(["V1", "V2", "V3", "V4", "V5"]);
    expect(backupVersion("Sat")).toBeNull();
  });
  it("runs at 4:30 PM Detroit in both EST and EDT", () => {
    expect(isBackupWindow(new Date("2026-12-10T21:30:00Z"))).toBe(true);   // EST: 16:30
    expect(isBackupWindow(new Date("2026-12-10T20:30:00Z"))).toBe(false);  // 15:30
    expect(isBackupWindow(new Date("2026-07-09T20:30:00Z"))).toBe(true);   // EDT: 16:30
    expect(isBackupWindow(new Date("2026-12-12T21:30:00Z"))).toBe(false);  // Saturday
    expect(isBackupWindow(new Date("2026-12-25T21:30:00Z"), ["2026-12-25"])).toBe(false);
  });
  it("names files with date and version", () => {
    expect(backupFileName(new Date("2026-12-10T21:30:00Z"))).toBe("CSR_Desk_Backup_2026-12-10_V4.xlsx");
    expect(detroitParts(new Date("2026-12-11T03:00:00Z")).date).toBe("2026-12-10");
  });
});

describe("suggestions never guess uncertain values", () => {
  it("maps only unambiguous faults", () => {
    expect(suggestFault("FedEx Error")).toBe("FEDEX");
    expect(suggestFault("Possible FedEx")).toBeNull();
    expect(suggestFault("Production / FedEx")).toBeNull();
    expect(suggestFault("")).toBeNull();
  });
  it("maps resolution and products", () => {
    expect(suggestResolution("Refund offered")).toBe("REFUND");
    expect(suggestResolution("Reprint or refund")).toBeNull();
    expect(suggestProducts("RIGID", "Foamcore SS")).toEqual(["FOAMCORE"]);
    expect(suggestProducts("BANNER", "18oz DS banner")).toEqual(["18OZ DS"]);
  });
});

describe("assisted entry", () => {
  it("extracts identifiers as text", () => {
    const s = extractFromText("Ticket #391900\nOrder # 000123456\nTracking: 0012345678901\nActual shipping cost: $22.24\nShipped overnight");
    const get = (f: string) => s.find((x) => x.field === f)?.value;
    expect(get("ticket_id")).toBe("391900");
    expect(get("order_number")).toBe("000123456");
    expect(get("original_tracking")).toBe("0012345678901");
    expect(get("actual_shipping_cost")).toBe("22.24");
    expect(get("shipping_methods")).toBe("OVERNIGHT");
  });
});

describe("import dry run", () => {
  const sheets = {
    "Master Data": [
      ["Ticket #", "Original Order #", "Opened", "Ticket Status", "Material Type", "Customer Shipping", "Order Total", "Claim Status", "LIMITS Status", "LIMITS Problem", "Mystery Column"],
      ["100001", "000000000001", "2026-12-01 09:00:00", "Closed", "RIGID", "0", "$12.50", "Needs verification", "Filed in LIMITS", "LATE", "kept"],
      ["100001", "000000000001", "", "", "", "", "", "", "", "", ""],
      ["", "0000777", "", "", "", "", "", "", "", "", ""],
    ].map((r) => r.map((t) => ({ text: t, numeric: false }))),
    "Source Archive": [["Ticket #", "Original Order #", "Source File"], ["100001", "000000000001", "old.xlsx"]].map((r) => r.map((t) => ({ text: t, numeric: false }))),
    "Field Review": [["Ticket #", "Original Order #", "Field", "Selected Value", "Source Alternatives"], ["100001", "000000000001", "Material", "Foamcore", "PVC"]].map((r) => r.map((t) => ({ text: t, numeric: false }))),
  };
  const d = dryRunWorkbook("SYNTHETIC_test.xlsx", sheets);
  it("never combines duplicate ticket IDs and keeps order-only rows separate", () => {
    expect(d.records.map((r) => r.ticket_id)).toEqual(["100001", null]);
    expect(d.issues.some((i) => /Duplicate/.test(i.message))).toBe(true);
    expect(d.records[1].order_number).toBe("0000777");
  });
  it("maps statuses without assuming", () => {
    const f = d.records[0].filings;
    expect(f.find((x) => x.kind === "limits")?.review_state).toBe("FILED");
    expect(f.find((x) => x.kind === "limits")?.filed_at).toBeNull();
    expect(f.find((x) => x.kind === "claim")?.review_state).toBe("NEEDS REVIEW");
    expect(d.records[1].filings).toEqual([]);
  });
  it("flags zero and formatted money, keeps unmapped columns and all rows", () => {
    expect(d.issues.some((i) => /Customer Shipping is 0/.test(i.message))).toBe(true);
    expect(d.issues.some((i) => /Order Total/.test(i.message))).toBe(true);
    expect(d.records[0].extra["Mystery Column"]).toBe("kept");
    expect(d.counts.rawRows).toBe(5);
    expect(d.counts.fieldReview).toBe(1);
    expect(d.records[0].fields.opened_on).toBe("2026-12-01");
  });
  it("reconciles audited local changes but never blanks and excludes test filings", () => {
    const local = readLocalBackup({ format: "csrdesk-v1", state: { records: [{ _id: "100001", "Claim Status": "Filed" }], audit: [
      { ticket: "100001", record: "100001", reason: "Manual edit", before: {}, after: { "Issue": "Late", "Customer / Contact": null } },
      { ticket: "100001", record: "100001", reason: "User confirmed official submission", before: {}, after: { "Claim Status": "Filed" } },
    ] } });
    expect(local.excludedFilings).toEqual(["100001 claim"]);
    const r = reconcileLocal(d, local);
    expect(r.applied).toEqual([{ ticket: "100001", field: "issue", from: null, to: "Late" }]);
    expect(r.skipped.some((s) => s.reason === "blank never overwrites")).toBe(true);
  });
});

describe("workbook", () => {
  it("includes all required sheets and keeps IDs as text", () => {
    const s = buildWorkbookSheets({
      fieldDefs: [{ entity: "ticket", field: "order_number", label: "Original Order #", ftype: "digits", sort_order: 1 }],
      tickets: [{ id: "u1", ticket_id: "100001", record_key: "100001", order_number: "0001", ticket_status: "Closed" }],
      filings: [], notes: [], orderLines: [], shipments: [], resolutions: [], audit: [], snapshots: [], raw: [], conflicts: [], batches: [],
      exportedAt: "x", label: "y",
    });
    for (const n of ["Master Data", "LIMITS", "Claims", "Filed", "Closed Tickets", "Source Archive", "Field Review", "Audit Log", "Filing Snapshots", "Source Inventory"]) expect(s[n]).toBeDefined();
    expect(s["Master Data"][1][2]).toBe("0001");
    expect(s["Closed Tickets"].length).toBe(2);
  });
});

import { verifyBackup } from "../lib/verifyBackup";
describe("backup restore round trip", () => {
  it("re-reads every cell and re-imports every record, filing and note", async () => {
    const fieldDefs = JSON.parse(require("node:fs").readFileSync("test/fixtures/synthetic/field_defs.json", "utf8"));
    const fx = (t: string) => JSON.parse(require("node:fs").readFileSync(`test/fixtures/synthetic/${t}.json`, "utf8"));
    const data = { fieldDefs, tickets: fx("ticket_overview"), filings: fx("filing_queue"), notes: fx("ticket_notes"), orderLines: [], shipments: [], resolutions: [],
      audit: fx("audit_log"), snapshots: [], raw: [], conflicts: fx("field_conflicts"), batches: [], exportedAt: "x", label: "t" };
    const sheets = buildWorkbookSheets(data as any);
    const back = await readXlsx(buildXlsx(sheets).buffer as ArrayBuffer, parse);
    const v = verifyBackup(sheets, back, "CSR_Desk_Backup_test.xlsx", { tickets: data.tickets.length, filings: data.filings.length, notes: data.notes.length });
    expect(v.mismatches).toEqual([]);
    const dry = dryRunWorkbook("x.xlsx", back);
    const t = dry.records.find((r) => r.ticket_id === "900102")!;
    const src = data.tickets.find((x: any) => x.ticket_id === "900102");
    expect(t.order_number).toBe(src.order_number);
    expect(t.fields.original_tracking).toBe(src.original_tracking);
    expect(Number(t.fields.affected_product_cost)).toBe(Number(src.affected_product_cost));
    expect(dry.records.find((r) => r.ticket_id === null)?.order_number).toBe("0009000099");
  });
});
