"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { loadTable, rpc } from "@/lib/api";
import { gatherBackupData } from "@/lib/gather";
import { buildWorkbookSheets, rowCounts } from "@/lib/workbook";
import { buildXlsx, readXlsx } from "@/lib/xlsx";
import { backupFileName } from "@/lib/dates";
import { BASELINE, dryRunWorkbook, readLocalBackup, reconcileLocal, type DryRun } from "@/lib/importMap";
import { useApp } from "../ui";

function download(name: string, data: BlobPart, type: string) {
  const u = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a"); a.href = u; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(u), 2000);
}
const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export function ImportExport() {
  const app = useApp();
  const owner = app.role === "owner";
  const [runs, setRuns] = useState<any[]>([]);
  const [busy, setBusy] = useState("");
  const [dry, setDry] = useState<DryRun | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [recon, setRecon] = useState<ReturnType<typeof reconcileLocal> & { excluded: string[] } | null>(null);
  const [result, setResult] = useState<any>(null);

  const loadRuns = async () => { try { setRuns(await loadTable("backup_runs", "started_at", false, 60)); } catch (e) { app.notify((e as Error).message, true); } };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadRuns(); }, []);

  const exportXlsx = async () => {
    setBusy("Building workbook…");
    try {
      const name = backupFileName(new Date(), "CSR_Desk_Export");
      const data = await gatherBackupData(supabase(), name);
      const sheets = buildWorkbookSheets(data);
      download(name, buildXlsx(sheets) as BlobPart, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      const c = rowCounts(sheets);
      app.notify(`Exported ${c["Master Data"]} records, ${c["Audit Log"]} audit entries`);
    } catch (e) { app.notify("Export failed: " + (e as Error).message, true); } finally { setBusy(""); }
  };

  const exportJson = async () => {
    setBusy("Building JSON snapshot…");
    try {
      const data = await gatherBackupData(supabase(), "json");
      download(backupFileName(new Date(), "CSR_Desk_Snapshot").replace(".xlsx", ".json"),
        JSON.stringify({ format: "csrdesk-cloud-v1", ...data }, null, 1), "application/json");
    } catch (e) { app.notify((e as Error).message, true); } finally { setBusy(""); }
  };

  const runBackup = async () => {
    setBusy("Running backup on the server…");
    try {
      const { data, error } = await supabase().functions.invoke("daily-backup", { body: { manual: true } });
      if (error) throw new Error(error.message);
      app.notify(data?.status === "succeeded" ? `Backup saved: ${data.file_path}` : `Backup ${data?.status}: ${data?.error || ""}`, data?.status !== "succeeded");
      await loadRuns();
    } catch (e) { app.notify("Backup failed: " + (e as Error).message, true); await loadRuns(); } finally { setBusy(""); }
  };

  const getBackup = async (r: any) => {
    const { data, error } = await supabase().storage.from("backups").createSignedUrl(r.file_path, 120, { download: true });
    if (error) { app.notify(error.message, true); return; }
    location.href = data.signedUrl;
  };

  const onFile = async (f: File | null) => {
    setDry(null); setRecon(null); setResult(null); setFile(f);
    if (!f) return;
    setBusy("Reading file…");
    try {
      if (/\.json$/i.test(f.name)) { app.notify("Load the workbook first, then add the local JSON backup to reconcile.", true); return; }
      const sheets = await readXlsx(await f.arrayBuffer(), (s) => new DOMParser().parseFromString(s, "application/xml"));
      setDry(dryRunWorkbook(f.name, sheets));
    } catch (e) { app.notify((e as Error).message, true); } finally { setBusy(""); }
  };

  const onLocalJson = async (f: File | null) => {
    if (!f || !dry) return;
    try {
      const local = readLocalBackup(JSON.parse(await f.text()));
      const r = reconcileLocal(dry, local);
      setRecon({ ...r, excluded: local.excludedFilings }); setDry({ ...dry });
    } catch (e) { app.notify((e as Error).message, true); }
  };

  const saveDryRun = async () => {
    if (!dry) return;
    try {
      await rpc("import_begin", { p_source_file: dry.sourceFile, p_mode: "dry_run", p_counts: dry.counts, p_report: { issues: dry.issues.slice(0, 2000), unmapped: dry.unmappedColumns, sheets: dry.sheets, reconcile: recon } });
      app.notify("Dry-run report saved to the Source Inventory");
    } catch (e) { app.notify((e as Error).message, true); }
  };

  const commit = async () => {
    if (!dry || !file) return;
    const ok = await app.confirm({
      title: "Import into the database?",
      body: <p>{dry.records.length} records, {dry.raw.length} original rows and {dry.conflicts.length} review rows from <b>{dry.sourceFile}</b>. Existing tickets are never merged or overwritten. Invalid values are kept as review items, not saved.</p>,
      requireCheck: "I reviewed the dry-run report and I am authorized to import this file.", ok: "Import",
    });
    if (!ok) return;
    let batch = "";
    try {
      setBusy("Starting import…");
      batch = await rpc("import_begin", { p_source_file: dry.sourceFile, p_mode: "commit", p_counts: dry.counts, p_report: { unmapped: dry.unmappedColumns } });
      setBusy("Saving original file…");
      const path = `${batch}/${dry.sourceFile.replace(/[^\w.\- ]/g, "_")}`;
      const up = await supabase().storage.from("source-files").upload(path, file, { upsert: false });
      if (up.error) throw new Error("Original file upload failed: " + up.error.message);
      let n = 0;
      for (const c of chunk(dry.raw, 500)) { setBusy(`Archiving original rows ${n}/${dry.raw.length}…`); await rpc("import_raw_rows", { p_batch: batch, p_rows: c }); n += c.length; }
      for (const c of chunk(dry.conflicts, 500)) await rpc("import_conflicts", { p_batch: batch, p_rows: c });
      const totals = { created: 0, filings: 0, flagged_fields: 0, skipped: [] as any[] };
      n = 0;
      for (const c of chunk(dry.records, 25)) {
        setBusy(`Importing records ${n}/${dry.records.length}…`);
        const r = await rpc("import_records", { p_batch: batch, p_records: c });
        totals.created += r.created; totals.filings += r.filings; totals.flagged_fields += r.flagged_fields; totals.skipped.push(...r.skipped);
        n += c.length;
      }
      await rpc("import_finish", { p_batch: batch, p_status: "complete", p_report: { ...totals, storage_path: path, reconcile: recon } });
      setResult(totals); await app.reload(); app.notify(`Imported ${totals.created} records`);
    } catch (e) {
      app.notify("Import stopped: " + (e as Error).message, true);
      if (batch) await rpc("import_finish", { p_batch: batch, p_status: "failed", p_report: { error: (e as Error).message } }).catch(() => {});
    } finally { setBusy(""); }
  };

  const cmp = (label: string, got: number, exp: number | null) => (
    <tr key={label}><td>{label}</td><td>{got}</td><td>{exp ?? "—"}</td><td>{exp === null ? "" : got === exp ? <span className="pill good">match</span> : <span className="pill warn">differs</span>}</td></tr>
  );
  const isBaseline = dry?.sourceFile === BASELINE.file;

  return (
    <>
      {busy && <div className="notice">{busy}</div>}
      <div className="panel">
        <h2>Export</h2>
        <p>One consolidated workbook: Master Data, LIMITS, Claims, Filed, Closed Tickets, Notes, Order Lines, Shipments, Resolutions, Audit Log, Filing Snapshots, Source Archive, Field Review and Source Inventory. Identifiers are written as text so leading zeros are kept.</p>
        <div className="tools"><button className="primary" disabled={!!busy} onClick={exportXlsx}>Download Excel workbook</button><button disabled={!!busy} onClick={exportJson}>Download JSON snapshot</button></div>
      </div>

      <div className="panel">
        <h2>Daily backups</h2>
        <p>Every workday at 4:30 PM Eastern the server saves one consolidated workbook (Mon V1 … Fri V5) to private storage, then re-downloads it to verify the checksum. A failed run shows a red alert at the top of every page.</p>
        {app.canWrite && <p><button disabled={!!busy} onClick={runBackup}>Run a backup now</button></p>}
        <div className="tablewrap" style={{ maxHeight: 340 }}><table>
          <thead><tr><th>Date</th><th>Version</th><th>Kind</th><th>Status</th><th>Size</th><th>Rows</th><th>File</th></tr></thead>
          <tbody>{runs.map((r) => (
            <tr key={r.id}><td>{r.run_date}</td><td>{r.version_label}</td><td>{r.kind}</td>
              <td><span className={"pill " + (r.status === "succeeded" ? "good" : r.status === "failed" ? "bad" : "")}>{r.status}</span>{r.error && <small> {r.error}</small>}</td>
              <td>{r.bytes ? `${(r.bytes / 1024).toFixed(0)} KB` : "—"}</td><td>{r.row_counts?.["Master Data"] ?? "—"}</td>
              <td>{r.status === "succeeded" && r.file_path ? <button className="small" onClick={() => getBackup(r)}>Download</button> : "—"}</td></tr>
          ))}{!runs.length && <tr><td colSpan={7} className="muted">No backups yet.</td></tr>}</tbody>
        </table></div>
      </div>

      <div className="panel">
        <h2>Import historical data</h2>
        {app.env !== "production" ? <div className="notice warn">This is the {app.env} project: files are never imported here, whatever they are called. A dry run reads the file only in your browser; only counts are saved. Use generated fictional fixtures for testing.</div>
          : app.refs.settings.import_authorized !== true && <div className="notice warn">Real customer data import is locked until company authorization is recorded in Settings.</div>}
        <p>Step 1 · Choose the master workbook (.xlsx). The dry run checks counts, duplicate IDs, leading zeros, dates, money values and filing statuses — nothing is written.</p>
        <input type="file" accept=".xlsx" onChange={(e) => onFile(e.target.files?.[0] || null)} />
        {dry && (
          <>
            <h3 style={{ marginTop: 14 }}>Dry run · {dry.sourceFile}</h3>
            <div className="tablewrap" style={{ maxHeight: 360 }}><table>
              <thead><tr><th>Check</th><th>In file</th><th>Expected (baseline)</th><th /></tr></thead>
              <tbody>
                {cmp("Master rows (incl. order-only)", dry.counts.master, isBaseline ? BASELINE.master : null)}
                {cmp("Closed", dry.counts.closed, isBaseline ? BASELINE.closed : null)}
                {cmp("LIMITS records", dry.counts.limits, isBaseline ? BASELINE.limits : null)}
                {cmp("LIMITS filed", dry.counts.limitsFiled, isBaseline ? BASELINE.limitsFiled : null)}
                {cmp("Claims outstanding / unverified", dry.counts.claimsOutstanding, isBaseline ? BASELINE.claimsOutstanding : null)}
                {cmp("Claims filed", dry.counts.claimsFiled, isBaseline ? BASELINE.claimsFiled : null)}
                {cmp("Source Archive rows", dry.counts.sourceArchive, isBaseline ? BASELINE.sourceArchive : null)}
                {cmp("Field Review rows", dry.counts.fieldReview, isBaseline ? BASELINE.fieldReview : null)}
                {cmp("All original rows preserved (every sheet)", dry.counts.rawRows, null)}
              </tbody>
            </table></div>
            <p><b>{dry.issues.filter((i) => i.level === "error").length}</b> errors · <b>{dry.issues.filter((i) => i.level === "warning").length}</b> warnings · sheets: {Object.entries(dry.sheets).map(([k, v]) => `${k} (${v})`).join(", ")}</p>
            {dry.unmappedColumns.length > 0 && <p className="warning">Columns kept as “other source fields” (not mapped): {dry.unmappedColumns.join(", ")}</p>}
            {dry.issues.length > 0 && (
              <details><summary>Show issues</summary>
                <div className="tablewrap" style={{ maxHeight: 300 }}><table><thead><tr><th>Level</th><th>Sheet</th><th>Row</th><th>Ticket</th><th>Issue</th></tr></thead>
                  <tbody>{dry.issues.slice(0, 1000).map((i, k) => <tr key={k}><td>{i.level}</td><td>{i.sheet}</td><td>{i.row}</td><td>{i.ticket}</td><td style={{ whiteSpace: "normal" }}>{i.message}</td></tr>)}</tbody></table></div>
              </details>
            )}
            <p style={{ marginTop: 12 }}>Step 2 (optional) · Add the local app JSON backup (csrdesk-v1) to apply changes you made after this workbook. Test filings from the local app are excluded.</p>
            <input type="file" accept=".json" onChange={(e) => onLocalJson(e.target.files?.[0] || null)} />
            {recon && <p>{recon.applied.length} audited local change(s) will be applied · {recon.skipped.length} skipped · {recon.excluded.length} local test filing(s) excluded.
              <details><summary>Details</summary><pre className="history">{JSON.stringify(recon, null, 1)}</pre></details></p>}
            <div className="tools" style={{ marginTop: 12 }}>
              {owner && <button onClick={saveDryRun}>Save dry-run report</button>}
              {owner && app.env === "production" && <button className="primary" disabled={!!busy || dry.issues.some((i) => i.level === "error" && !/Duplicate|neither/.test(i.message))} onClick={commit}>Step 3 · Import</button>}
              {app.env !== "production" && <small>Files can only be imported in the production project.</small>}
            </div>
          </>
        )}
        {owner && app.env === "development" && (
          <p style={{ marginTop: 12 }}><button disabled={!!busy} onClick={async () => {
            if (!(await app.confirm({ title: "Generate fictional fixtures?", body: <p>Creates 10 fictional records (IDs 910000+) with notes, source rows, review rows and LIMITS filings, through the import process. Development only.</p> }))) return;
            try { const r = await rpc("generate_synthetic_fixtures", { p_count: 10 }); await app.reload(); app.notify(`Created fixtures ${r.first_ticket}–${r.last_ticket}`); }
            catch (e) { app.notify((e as Error).message, true); }
          }}>Generate fictional fixtures (development)</button></p>
        )}
        {result && <div className="notice">Imported {result.created} records and {result.filings} filings. {result.flagged_fields} value(s) were flagged for review instead of saved. {result.skipped.length} skipped (already existed / invalid): {result.skipped.slice(0, 20).map((s: any) => s.ticket_id || s.order_number).join(", ")}</div>}
      </div>
    </>
  );
}
