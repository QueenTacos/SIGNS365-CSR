"use client";
import { useMemo, useState } from "react";
import { matches, sortRows, SEARCH_KEYS, type SortKey } from "@/lib/listing";
import { fmtDate } from "@/lib/dates";
import { StatusPill, useApp } from "../ui";

export function TicketList({ mode }: { mode: "closed" }) {
  const app = useApp();
  const [q, setQ] = useState(""), [sort, setSort] = useState<SortKey>("oldest"), [mat, setMat] = useState("");
  const rows = useMemo(() => {
    let r = app.tickets.filter((t) => mode === "closed" ? String(t.ticket_status || "").toLowerCase() === "closed" : true);
    if (mat) r = r.filter((t) => mat === "Unclassified" ? !t.material_type : t.material_type === mat);
    return sortRows(r.filter((t) => matches(t, q, SEARCH_KEYS)), sort, (t) => Number(t.affected_product_cost ?? t.limits_value ?? NaN) || null);
  }, [app.tickets, mode, q, sort, mat]);
  return (
    <>
      <div className="notice">Closed tickets keep their own LIMITS and Claims status — closing never marks anything filed.</div>
      <div className="toolbar">
        <input placeholder="Search ticket, order, customer, material…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="oldest">Oldest first</option><option value="newest">Newest first</option><option value="ticket">Ticket #</option><option value="value">Highest value</option>
        </select>
        <select value={mat} onChange={(e) => setMat(e.target.value)}>
          <option value="">All materials</option>{app.refs.materials.map((m) => <option key={m.code}>{m.code}</option>)}<option>Unclassified</option>
        </select>
      </div>
      <p className="muted">{rows.length} records</p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Ticket</th><th>Opened</th><th>Closed</th><th>Order #</th><th>Customer / Contact</th><th>Material</th><th>Issue</th><th>LIMITS</th><th>Claims</th><th /></tr></thead>
          <tbody>{rows.map((t) => (
            <tr key={t.id}>
              <td><b>{t.ticket_id || t.record_key}</b></td><td>{fmtDate(t.opened_on)}</td><td>{fmtDate(t.closed_on)}</td><td>{t.order_number || "—"}</td>
              <td><span className="truncate">{t.customer_contact || "—"}</span></td><td><span className="truncate">{t.material || t.material_type || "—"}</span></td>
              <td><span className="truncate">{t.issue || "—"}</span></td><td><StatusPill s={t.limits_status} /></td><td><StatusPill s={t.claim_status} /></td>
              <td><button className="small" onClick={() => app.open(t.id)}>Open</button></td>
            </tr>))}
          </tbody>
        </table>
      </div>
    </>
  );
}
