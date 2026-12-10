"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { loadAll, rpc, ApiError } from "@/lib/api";
import { StatusPill, useApp } from "../ui";

export function DataReview() {
  const app = useApp();
  const [tab, setTab] = useState<"conflicts" | "archive">("conflicts");
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [status, setStatus] = useState("OPEN"), [q, setQ] = useState("");
  const [archive, setArchive] = useState<any[]>([]), [aq, setAq] = useState(""), [busy, setBusy] = useState(false);

  const load = async () => {
    try { setConflicts(await loadAll<any>("field_conflicts", "*", "id")); } catch (e) { app.notify((e as Error).message, true); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const searchArchive = async () => {
    const s = aq.trim();
    if (!s) return;
    setBusy(true);
    try {
      const { data, error } = await supabase().from("raw_source_rows").select("*")
        .or(`ticket_id.eq.${s.replace(/[^0-9A-Za-z-]/g, "")},order_number.eq.${s.replace(/[^0-9]/g, "") || "x"}`).order("id").limit(300);
      if (error) throw new ApiError(error.message);
      setArchive(data || []);
    } catch (e) { app.notify((e as Error).message, true); } finally { setBusy(false); }
  };

  const resolve = async (c: any) => {
    const r = prompt(`How was "${c.field}" resolved for ${c.ticket_id || c.order_number}?`);
    if (!r?.trim()) return;
    try { await rpc("resolve_conflict", { p_conflict: c.id, p_resolution: r }); await load(); await app.reload(); app.notify("Resolved"); }
    catch (e) { app.notify((e as Error).message, true); }
  };

  const rows = conflicts.filter((c) => (!status || c.status === status) && (!q.trim() || [c.ticket_id, c.order_number, c.field, c.selected_value, c.alternatives].some((v) => String(v ?? "").toLowerCase().includes(q.toLowerCase()))));
  const ticketFor = (c: any) => app.tickets.find((t) => (c.ticket_id && t.ticket_id === c.ticket_id) || (!c.ticket_id && t.order_number === c.order_number));

  return (
    <>
      <div className="tabs">
        <button className={tab === "conflicts" ? "active" : ""} onClick={() => setTab("conflicts")}>Field review · {conflicts.filter((c) => c.status === "OPEN").length} open</button>
        <button className={tab === "archive" ? "active" : ""} onClick={() => setTab("archive")}>Source archive</button>
      </div>
      {tab === "conflicts" && (
        <>
          <div className="notice">Historical discrepancies are preserved exactly as imported. Review them before changing the master record; open conflicts on form fields put the filing in NEEDS REVIEW.</div>
          <div className="toolbar">
            <input placeholder="Search ticket, order, field, value…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="OPEN">Open</option><option value="RESOLVED">Resolved</option><option value="">All</option></select>
          </div>
          <div className="tablewrap"><table>
            <thead><tr><th>Ticket #</th><th>Order #</th><th>Field</th><th>Selected value</th><th>Source alternatives</th><th>Status</th><th /></tr></thead>
            <tbody>{rows.map((c) => {
              const t = ticketFor(c);
              return (
                <tr key={c.id}>
                  <td>{c.ticket_id || "—"}</td><td>{c.order_number || "—"}</td><td>{c.field}</td>
                  <td style={{ whiteSpace: "normal", maxWidth: 260 }}>{c.selected_value ?? "—"}</td>
                  <td style={{ whiteSpace: "normal", maxWidth: 420 }}>{c.alternatives ?? "—"}</td>
                  <td>{c.status === "OPEN" ? <StatusPill s="NEEDS REVIEW" /> : <span className="pill good" title={c.resolution}>RESOLVED</span>}</td>
                  <td className="tools">{t && <button className="small" onClick={() => app.open(t.id)}>Open</button>}{c.status === "OPEN" && app.canWrite && <button className="small" onClick={() => resolve(c)}>Resolve</button>}</td>
                </tr>);
            })}</tbody>
          </table></div>
        </>
      )}
      {tab === "archive" && (
        <>
          <div className="toolbar">
            <input placeholder="Exact ticket # or order #" value={aq} onChange={(e) => setAq(e.target.value)} onKeyDown={(e) => e.key === "Enter" && searchArchive()} />
            <button onClick={searchArchive} disabled={busy}>Search archive</button>
          </div>
          <p className="muted">Every original source row is kept unchanged. {archive.length} row(s) shown.</p>
          {archive.map((r) => (
            <details key={r.id}><summary>{r.ticket_id || "(no ticket)"} · {r.order_number || "—"} · {r.source_file} · {r.sheet} · row {r.row_number}</summary>
              <pre className="history">{JSON.stringify(r.data, null, 2)}</pre></details>
          ))}
        </>
      )}
    </>
  );
}
