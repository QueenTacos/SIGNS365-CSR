"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { rpc, ApiError } from "@/lib/api";
import { useApp } from "../ui";

export function AiActivity() {
  const app = useApp();
  const [previews, setPreviews] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const load = async () => {
    try {
      setPreviews(await rpc("list_ai_previews", { p_limit: 200 }));
      const { data, error } = await supabase().from("audit_log").select("*").eq("source", "ai").order("id", { ascending: false }).limit(300);
      if (error) throw new ApiError(error.message);
      setAudit(data || []);
    } catch (e) { app.notify((e as Error).message, true); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);
  const undo = async (a: any) => {
    if (!(await app.confirm({ title: "Undo this AI change?", body: <p>Restores the previous values as a new audited change.</p>, ok: "Undo" }))) return;
    try { await rpc("revert_audit", { p_audit_id: a.id, p_confirm: true, p_reason: "Undo AI change #" + a.id }); await app.reload(); await load(); app.notify("Undone"); }
    catch (e) { app.notify((e as Error).message, true); }
  };
  const ticketFor = (key: string) => app.tickets.find((t) => t.record_key === key);
  const decide = async (p: any, approve: boolean) => {
    const ok = await app.confirm({
      title: approve ? `Approve AI change to ${p.record_key}?` : `Reject AI change to ${p.record_key}?`,
      body: (<div><p>{p.client} proposed (evidence: “{p.evidence}”):</p>
        <div className="history">{Object.keys(p.changes).map((k) => `${k}: ${JSON.stringify(p.before?.[k] ?? null)} → ${JSON.stringify(p.changes[k])}`).join("\n")}</div>
        {approve && <p>The assistant can save exactly this within 30 minutes. If the record changes first, the save is refused.</p>}</div>),
      ok: approve ? "Approve" : "Reject", danger: !approve,
    });
    if (!ok) return;
    try { await rpc("review_ai_preview", { p_preview: p.id, p_approve: approve, p_confirm: true }); await load(); app.notify(approve ? "Approved — tell the assistant to commit" : "Rejected"); }
    catch (e) { app.notify((e as Error).message, true); }
  };
  const pending = previews.filter((p) => p.status === "PENDING");
  return (
    <>
      <div className="notice">ChatGPT and Claude never edit the database directly. They preview a change, you approve it here in CSR Desk, then they commit it — the server refuses unapproved saves. Neither can mark anything as filed. Every saved AI change appears here and can be undone.</div>
      <div className="panel">
        <h2>Waiting for your approval ({pending.length})</h2>
        {!pending.length && <p className="muted">Nothing waiting. Previews from ChatGPT or Claude appear here; nothing is saved until you approve.</p>}
        {pending.map((p) => (
          <div key={p.id} className="history">
            <small>{new Date(p.created_at).toLocaleString()} · {p.client} · {p.record_key} · expires {new Date(p.expires_at).toLocaleTimeString()}</small>{"\n"}
            Evidence: {p.evidence}
            {Object.keys(p.changes).map((k) => <div key={k} className="diff">{k}: <del>{JSON.stringify(p.before?.[k] ?? null)}</del> → <ins>{JSON.stringify(p.changes[k])}</ins></div>)}
            {app.canWrite && <div className="tools"><button className="small primary" onClick={() => decide(p, true)}>Approve</button><button className="small danger" onClick={() => decide(p, false)}>Reject</button></div>}
          </div>
        ))}
      </div>
      <div className="panel">
        <h2>Saved AI changes ({audit.length})</h2>
        {!audit.length && <p className="muted">None yet.</p>}
        {audit.map((a) => {
          const t = ticketFor(a.record_key);
          return (
            <div key={a.id} className="history">
              <small>#{a.id} · {new Date(a.at).toLocaleString()} · {a.actor_label} · {a.record_key} · {a.action}</small>{"\n"}{a.reason}
              {a.after && Object.keys(a.after).map((k) => <div key={k} className="diff">{k}: <del>{JSON.stringify(a.before?.[k] ?? null)}</del> → <ins>{JSON.stringify(a.after[k])}</ins></div>)}
              <div className="tools">{t && <button className="small" onClick={() => app.open(t.id, "history")}>Open ticket</button>}{app.canWrite && a.action === "update" && <button className="small" onClick={() => undo(a)}>Undo</button>}</div>
            </div>
          );
        })}
      </div>
      <div className="panel">
        <h2>Previews ({previews.length})</h2>
        <div className="tablewrap" style={{ maxHeight: 400 }}><table>
          <thead><tr><th>Created</th><th>Assistant</th><th>Record</th><th>Status</th><th>Changes</th><th>Evidence</th></tr></thead>
          <tbody>{previews.map((p) => (
            <tr key={p.id}><td>{new Date(p.created_at).toLocaleString()}</td><td>{p.client}</td><td>{p.record_key}</td><td>{p.status}</td>
              <td style={{ whiteSpace: "normal", minWidth: 220 }}>{Object.entries(p.changes).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("; ")}</td>
              <td style={{ whiteSpace: "normal", minWidth: 220 }}>{p.evidence}</td></tr>
          ))}</tbody>
        </table></div>
      </div>
    </>
  );
}
