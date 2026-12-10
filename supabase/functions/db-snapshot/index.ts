// Daily full database snapshot (JSON, gzip) — the restore source for private.restore_snapshot().
// Same triggers/auth as daily-backup: scheduler secret (checked against Vault) or a signed-in owner/editor.
// Never overwrites: if the dated name exists, an _attemptN suffix is used. Verified after upload.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
const gzip = async (s: string) => new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
const gunzip = async (b: Uint8Array) => await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
const VERSIONS: Record<string, string> = { Mon: "V1", Tue: "V2", Wed: "V3", Thu: "V4", Fri: "V5" };

function detroit(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Detroit", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), weekday: p.weekday as string };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const secret = req.headers.get("x-cron-secret");
  let isCron = false;
  if (secret) {
    const { data } = await admin.rpc("verify_cron_secret", { p_secret: secret });
    if (data !== true) return json({ error: "Bad scheduler secret" }, 401);
    isCron = true;
  } else {
    const { data: u } = await admin.auth.getUser((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!u?.user) return json({ error: "Not signed in" }, 401);
    const { data: me } = await admin.from("app_users").select("role, active").eq("user_id", u.user.id).maybeSingle();
    if (!me?.active || !["owner", "editor"].includes(me.role)) return json({ error: "Not allowed" }, 403);
  }
  const body = await req.json().catch(() => ({}));
  const now = new Date(), p = detroit(now);
  const kind = isCron ? (body?.test === true ? "test" : "scheduled") : "manual";
  if (kind === "scheduled") {
    if (!VERSIONS[p.weekday] || p.hour !== 16 || p.minute < 30) return json({ status: "skipped", reason: "outside 4:30 PM Detroit window" });
    const { data: done } = await admin.from("snapshot_runs").select("id").eq("run_date", p.date).eq("kind", "scheduled").eq("status", "succeeded").maybeSingle();
    if (done) return json({ status: "skipped", reason: "already done today" });
  }
  const base = `db/${p.date.slice(0, 4)}/${p.date.slice(5, 7)}/CSR_Desk_DB_${p.date}_${VERSIONS[p.weekday] || "MANUAL"}${kind === "scheduled" ? "" : "_" + kind}`;
  const { data: run, error: runErr } = await admin.from("snapshot_runs").insert({ run_date: p.date, kind, status: "running" }).select("id").single();
  if (runErr) return json({ status: "failed", error: runErr.message }, 500);
  try {
    const { data: snap, error } = await admin.rpc("full_snapshot");
    if (error) throw new Error("snapshot: " + error.message);
    const bytes = await gzip(JSON.stringify(snap));
    const sum = await hex(bytes);
    let path = "";
    for (let attempt = 1; attempt <= 20; attempt++) {   // never overwrite an earlier file
      path = `${base}${attempt > 1 ? "_attempt" + attempt : ""}.json.gz`;
      const up = await admin.storage.from("backups").upload(path, new Blob([bytes as BlobPart], { type: "application/gzip" }), { upsert: false });
      if (!up.error) break;
      if (!/exists|duplicate/i.test(up.error.message) || attempt === 20) throw new Error("upload: " + up.error.message);
    }
    const dl = await admin.storage.from("backups").download(path);
    if (dl.error || !dl.data) throw new Error("verify download failed");
    const stored = new Uint8Array(await dl.data.arrayBuffer());
    if ((await hex(stored)) !== sum) throw new Error("checksum mismatch after upload");
    const back = JSON.parse(await gunzip(stored));
    const counts: Record<string, number> = {};
    for (const [t, fp] of Object.entries(snap.fingerprints as Record<string, { count: number }>)) {
      if ((back.tables?.[t] || []).length !== fp.count) throw new Error(`verify: ${t} has ${(back.tables?.[t] || []).length} rows, expected ${fp.count}`);
      counts[t] = fp.count;
    }
    await admin.from("snapshot_runs").update({ status: "succeeded", file_path: path, bytes: stored.length, sha256: sum, row_counts: counts, finished_at: new Date().toISOString() }).eq("id", run.id);
    return json({ status: "succeeded", file_path: path, bytes: stored.length, sha256: sum, row_counts: counts });
  } catch (e) {
    await admin.from("snapshot_runs").update({ status: "failed", error: (e as Error).message, finished_at: new Date().toISOString() }).eq("id", run.id);
    return json({ status: "failed", error: (e as Error).message }, 500);
  }
});
