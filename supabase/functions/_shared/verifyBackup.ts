// GENERATED from lib/verifyBackup.ts by scripts/sync-shared.mjs — do not edit
// Restore verification: read the stored workbook back, compare every cell with what was written,
// then re-run the import mapping on it and confirm every record, filing and note would come back.
import type { ReadSheets, Sheets, Cell } from "./xlsx.ts";
import { dryRunWorkbook } from "./importMap.ts";

const asText = (v: Cell) => v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v);

export function verifyBackup(written: Sheets, readBack: ReadSheets, fileName: string, expect: { tickets: number; filings: number; notes: number }) {
  const mismatches: string[] = [];
  let cells = 0;
  for (const [name, rows] of Object.entries(written)) {
    const back = readBack[name.slice(0, 31)];
    if (!back) { mismatches.push(`missing sheet ${name}`); continue; }
    if (back.length !== rows.length) mismatches.push(`${name}: ${back.length} rows read, ${rows.length} written`);
    rows.forEach((r, i) => r.forEach((v, j) => {
      cells++;
      const got = back[i]?.[j]?.text ?? "";
      if (got !== asText(v) && mismatches.length < 25) mismatches.push(`${name}!R${i + 1}C${j + 1}: "${got}" ≠ "${asText(v)}"`);
    }));
  }
  const dry = dryRunWorkbook(fileName, readBack);
  const filings = dry.records.reduce((a, r) => a + r.filings.length, 0);
  const notes = dry.records.reduce((a, r) => a + r.notes.length, 0);
  const roundTrip = { records: dry.records.length, filings, notes, errors: dry.issues.filter((i) => i.level === "error").length };
  if (roundTrip.records !== expect.tickets) mismatches.push(`re-import would create ${roundTrip.records} records, expected ${expect.tickets}`);
  if (filings !== expect.filings) mismatches.push(`re-import would create ${filings} filings, expected ${expect.filings}`);
  if (notes !== expect.notes) mismatches.push(`re-import would restore ${notes} notes, expected ${expect.notes}`);
  return { ok: mismatches.length === 0, sheets: Object.keys(written).length, cells_compared: cells, round_trip: roundTrip, mismatches };
}
