// GENERATED from lib/xlsx.ts by scripts/sync-shared.mjs — do not edit
// Dependency-free XLSX writer and reader (works in browsers and Deno).
// Writer: identifiers are always written as text so leading zeros survive.
// Reader: returns every cell as the text Excel shows, plus whether it was stored as a number.

export type Cell = string | number | boolean | null | undefined;
export type Sheets = Record<string, Cell[][]>;

const enc = new TextEncoder();
const xmlEsc = (s: string) =>
  s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!,
  );
const colName = (n: number) => {
  let s = "";
  while (n > 0) { n--; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); }
  return s;
};
const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(a: Uint8Array) {
  let c = 0xffffffff;
  for (const b of a) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files: Record<string, string>): Uint8Array {
  const chunks: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const n = enc.encode(name), d = enc.encode(content), sum = crc32(d);
    const l = new Uint8Array(30 + n.length), v = new DataView(l.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true);
    v.setUint32(14, sum, true); v.setUint32(18, d.length, true); v.setUint32(22, d.length, true);
    v.setUint16(26, n.length, true); l.set(n, 30);
    const c = new Uint8Array(46 + n.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true);
    w.setUint32(16, sum, true); w.setUint32(20, d.length, true); w.setUint32(24, d.length, true);
    w.setUint16(28, n.length, true); w.setUint32(42, offset, true); c.set(n, 46);
    chunks.push(l, d); central.push(c); offset += l.length + d.length;
  }
  const len = central.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, central.length, true); v.setUint16(10, central.length, true);
  v.setUint32(12, len, true); v.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

/** Build an .xlsx. Numbers are written as numbers ONLY when typeof === "number"; strings stay text. */
export function buildXlsx(sheets: Sheets): Uint8Array {
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const names = Object.keys(sheets);
  const used = new Set<string>();
  const safe = names.map((n) => {
    let s = n.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet";
    let i = 2; while (used.has(s.toLowerCase())) s = s.slice(0, 28) + " " + i++;
    used.add(s.toLowerCase()); return s;
  });
  const f: Record<string, string> = {};
  f["[Content_Types].xml"] = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`;
  f["_rels/.rels"] = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  f["xl/workbook.xml"] = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${safe.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  f["xl/_rels/workbook.xml.rels"] = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${names.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`;
  f["xl/styles.xml"] = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF24566B"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  names.forEach((n, i) => {
    const rows = sheets[n];
    const header = (rows[0] || []).map((h) => String(h ?? ""));
    const max = Math.max(1, ...rows.map((r) => r.length));
    const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, j) => {
      if (v === null || v === undefined || v === "") return "";
      const a = colName(j + 1) + (ri + 1);
      const sty = ri === 0 ? ' s="1"' : "";
      if (typeof v === "number" && Number.isFinite(v)) return `<c r="${a}"${ri ? ' s="2"' : sty}><v>${v}</v></c>`;
      if (typeof v === "boolean") return `<c r="${a}" t="b"${sty}><v>${v ? 1 : 0}</v></c>`;
      return `<c r="${a}" t="inlineStr"${sty}><is><t xml:space="preserve">${xmlEsc(String(v).slice(0, 32767))}</t></is></c>`;
    }).join("")}</row>`).join("");
    const cols = Array.from({ length: max }, (_, j) => {
      const h = header[j] || "";
      const w = /note|source|alternative|original|after|before|answers|data/i.test(h) ? 45 : Math.min(32, Math.max(12, h.length + 2));
      return `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`;
    }).join("");
    f[`xl/worksheets/sheet${i + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData>${rows.length ? `<autoFilter ref="A1:${colName(max)}${rows.length}"/>` : ""}</worksheet>`;
  });
  return zipStore(f);
}

