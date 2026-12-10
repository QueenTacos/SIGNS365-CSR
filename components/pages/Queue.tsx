"use client";
import { useMemo, useState } from "react";
import { matches, sortRows, SEARCH_KEYS, type SortKey } from "@/lib/listing";
import { fmtDate } from "@/lib/dates";
import { StatusPill, useApp } from "../ui";

const STATUSES = ["NEEDS REVIEW", "INCOMPLETE", "READY TO FILE", "FILED", "NOT APPLICABLE"];

export function Queue({ kind }: { kind: "limits" | "claim" | "filed" }) {
  const app = useApp();
  const [q, setQ] = useState(""), [sort, setSort] = useState<SortKey>("oldest"), [mat, setMat] = useState(""), [status, setStatus] = useState("");
  const [showClosedOut, setShowClosedOut] = useState(false);
  const rows = useMemo(() => {
    let r = app.filings.filter((f) => kind === "filed" ? f.status === "FILED" : f.kind === kind && (showClosedOut || !["FILED", "NOT APPLICABLE"].includes(f.status)));
    if (mat) r = r.filter((f) => mat === "Unclassified" ? !(f.raw?.material_type || f.ticket_material_type) : (f.raw?.material_type || f.ticket_material_type) === mat);
    if (status) r = r.filter((f) => f.status === status);
    r = r.filter((f) => matches(f, q, SEARCH_KEYS));
    return sortRows(r, sort, (f) => f.sort_value);
  }, [app.filings, kind, q, sort, mat, status, showClosedOut]);

  const ready = rows.filter((r) => r.status === "READY TO FILE").length;
  return (
    <>
      {kind !== "filed" && (
        <div className="notice">
          {ready} ready to file. Open a record to see the answers in the exact order of the official {kind === "claim" ? "FedEx Claims" : "LIMITS"} form.
          Closed tickets are not treated as filed.
        </div>
      )}
      <div className="toolbar">
        <input placeholder="Search ticket, order, customer, material…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="oldest">Oldest first</option><option value="newest">Newest first</option>
          <option value="ticket">Ticket #</option><option value="value">Highest value</option>
        </select>
        <select value={mat} onChange={(e) => setMat(e.target.value)}>
          <option value="">All materials</option>{app.refs.materials.map((m) => <option key={m.code}>{m.code}</option>)}<option>Unclassified</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All filing statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
        {kind !== "filed" && <label className="tools" style={{ fontSize: 13 }}><input type="checkbox" checked={showClosedOut} onChange={(e) => setShowClosedOut(e.target.checked)} /> include filed / N/A</label>}
      </div>
      <p className="muted">{rows.length} records · dates missing sort last</p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Ticket</th>{kind === "filed" && <th>Form</th>}<th>Opened</th><th>Order #</th><th>Customer / Contact</th><th>Material</th><th>Issue</th><th>Ticket status</th><th>Filing</th>{kind === "filed" && <th>Filed</th>}<th /></tr></thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id}>
                <td><b>{f.ticket_id || f.record_key}</b>{f.seq > 1 && <small> #{f.seq}</small>}</td>
                {kind === "filed" && <td>{f.kind === "claim" ? "Claims" : "LIMITS"}</td>}
                <td>{fmtDate(f.opened_on)}</td>
                <td>{f.order_number || "—"}</td>
                <td><span className="truncate" title={f.customer_contact || ""}>{f.customer_contact || "—"}</span></td>
                <td><span className="truncate" title={f.material || ""}>{f.material || f.raw?.material_type || f.ticket_material_type || "—"}</span></td>
                <td><span className="truncate" title={f.issue || ""}>{f.issue || "—"}</span></td>
                <td>{f.ticket_status || "—"}</td>
                <td><StatusPill s={f.status} /> <small>{f.answered}/10</small></td>
                {kind === "filed" && <td>{f.filed_at ? new Date(f.filed_at).toLocaleDateString() : "date unknown"}</td>}
                <td><button className="small" onClick={() => app.open(f.ticket_uuid, f.kind, f.id)}>{kind === "filed" ? "View" : "File / review"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
