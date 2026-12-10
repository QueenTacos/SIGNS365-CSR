// Daily consolidated Excel backup.
// Triggered by pg_cron (header x-cron-secret, checked against Vault) at 20:30 and 21:30 UTC on weekdays; runs only when it is
// 4:30 PM in America/Detroit (handles EST/EDT), skips approved holidays and never runs twice per day.
// Also callable by a signed-in editor/owner for a manual backup.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { buildXlsx, readXlsx } from "../_shared/xlsx.ts";
import { verifyBackup } from "../_shared/verifyBackup.ts";
import { DOMParser } from "npm:@xmldom/xmldom@0.9.12";
import { buildWorkbookSheets, rowCounts } from "../_shared/workbook.ts";
import { gatherBackupData } from "../_shared/gather.ts";
import { backupVersion, detroitParts, isBackupWindow } from "../_shared/dates.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256(bytes: Uint8Array) {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

  // --- who is calling?
  const cronHeader = req.headers.get("x-cron-secret");
  let isCron = false;
  if (cronHeader) {
    const { data } = await admin.rpc("verify_cron_secret", { p_secret: cronHeader });
    if (data !== true) return json({ error: "Bad scheduler secret" }, 401);
    isCron = true;
  }
  if (!isCron) {
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: "Not signed in" }, 401);
    const { data: me } = await admin.from("app_users").select("role, active").eq("user_id", u.user.id).maybeSingle();
    if (!me?.active || !["owner", "editor"].includes(me.role)) return json({ error: "Not allowed" }, 403);
  }

  const now = new Date();
  const p = detroitParts(now);
  const kind = isCron ? "scheduled" : "manual";

  if (isCron) {
    const { data: settings } = await admin.from("app_settings").select("key, value").in("key", ["backup_enabled", "backup_holidays"]);
    const s = Object.fromEntries((settings || []).map((x) => [x.key, x.value]));
    if (s.backup_enabled === false) return json({ status: "skipped", reason: "backups turned off" });
    const holidays: string[] = Array.isArray(s.backup_holidays) ? s.backup_holidays : [];
    if (!isBackupWindow(now, [])) return json({ status: "skipped", reason: `not 4:30 PM Detroit (${p.date} ${p.hour}:${p.minute})` });
    if (holidays.includes(p.date)) {
      await admin.from("backup_runs").insert({ run_date: p.date, version_label: backupVersion(p.weekday), kind, status: "skipped", error: "approved holiday", finished_at: new Date().toISOString() });
      return json({ status: "skipped", reason: "holiday" });
    }
    const { data: done } = await admin.from("backup_runs").select("id").eq("run_date", p.date).eq("kind", "scheduled").eq("status", "succeeded").maybeSingle();
    if (done) return json({ status: "skipped", reason: "already backed up today" });
  }

  const version = backupVersion(p.weekday) || "MANUAL";
  const fileName = `CSR_Desk_Backup_${p.date}_${version}${kind === "manual" ? "_manual_" + String(p.hour).padStart(2, "0") + String(p.minute).padStart(2, "0") + String(now.getUTCSeconds()).padStart(2, "0") : ""}.xlsx`;
  let path = `${p.date.slice(0, 4)}/${p.date.slice(5, 7)}/${fileName}`;
  const { data: run, error: runErr } = await admin.from("backup_runs")
    .insert({ run_date: p.date, version_label: version, kind, status: "running", file_path: path }).select("id").single();
  if (runErr) return json({ status: "failed", error: runErr.message }, 500);

  try {
    const data = await gatherBackupData(admin, fileName, true);   // one consistent database snapshot
    const sheets = buildWorkbookSheets(data);
    const counts = rowCounts(sheets);
    const bytes = buildXlsx(sheets);
    const sum = await sha256(bytes);
    // Scheduled files are never overwritten (upsert false) and nothing deletes them: older versions are retained.
    for (let attempt = 1; ; attempt++) {   // never overwrite: a retry after a failed attempt gets _attemptN
      if (attempt > 1) path = path.replace(/(_attempt\d+)?\.xlsx$/, `_attempt${attempt}.xlsx`);
      const up = await admin.storage.from("backups").upload(path, new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), { upsert: false });
      if (!up.error) break;
      if (!/exists|duplicate/i.test(up.error.message) || attempt >= 20) throw new Error("upload: " + up.error.message);
    }
    await admin.from("backup_runs").update({ file_path: path }).eq("id", run.id);
    // Verify: download what was stored, compare checksum, then read it back and test a full restore mapping.
    const dl = await admin.storage.from("backups").download(path);
    if (dl.error || !dl.data) throw new Error("verify download: " + (dl.error?.message || "no data"));
    const stored = new Uint8Array(await dl.data.arrayBuffer());
    const storedSum = await sha256(stored);
    if (storedSum !== sum || stored.length !== bytes.length) throw new Error("checksum mismatch after upload");
    const back = await readXlsx(stored.buffer as ArrayBuffer, (x) => new DOMParser().parseFromString(x, "text/xml") as unknown as Document);
    const verification = { snapshot_at: data.snapshotAt, ...verifyBackup(sheets, back, fileName, { tickets: data.tickets.length, filings: data.filings.length, notes: data.notes.length }) };
    if (!verification.ok) {
      await admin.from("backup_runs").update({ status: "failed", bytes: bytes.length, sha256: sum, row_counts: counts, verification, error: "restore verification failed: " + verification.mismatches.slice(0, 3).join("; "), finished_at: new Date().toISOString() }).eq("id", run.id);
      return json({ status: "failed", error: "restore verification failed", verification }, 500);
    }
    await admin.from("backup_runs").update({
      status: "succeeded", bytes: bytes.length, sha256: sum, row_counts: counts, verification, finished_at: new Date().toISOString(),
    }).eq("id", run.id);
    return json({ status: "succeeded", file_path: path, bytes: bytes.length, sha256: sum, row_counts: counts, verification });
  } catch (e) {
    const msg = (e as Error).message;
    await admin.from("backup_runs").update({ status: "failed", error: msg, finished_at: new Date().toISOString() }).eq("id", run.id);
    return json({ status: "failed", error: msg }, 500);
  }
});
