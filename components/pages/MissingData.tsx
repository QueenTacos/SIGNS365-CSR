"use client";
import { useMemo, useState } from "react";
import { matches, sortRows, SEARCH_KEYS } from "@/lib/listing";
import { fmtDate } from "@/lib/dates";
import { StatusPill, useApp } from "../ui";

type Gap = { key: string; ticketUuid: string; record_key: string; opened_on: string | null; opened_time: string | null; order_number: string | null;
  customer_contact: string | null; category: string; detail: string; tab: string; filingId?: string; status?: string };

const CATS = ["Filing answers missing", "Needs review", "Master record gaps", "No LIMITS decision", "No Claims decision"];

export function MissingData() {
  const app = useApp();
  const [cat, setCat] = useState(""), [q, setQ] = useState("");
  const gaps = useMemo(() => {
    const out: Gap[] = [];
    for (const t of app.tickets) {
      const base = { ticketUuid: t.id, record_key: t.record_key, opened_on: t.opened_on, opened_time: t.opened_time, order_number: t.order_number, customer_contact: t.customer_contact };
      const miss = [!t.material_type && "Material Type", !t.opened_on && "Opened date", !t.order_number && "Order #", !t.ticket_status && "Ticket Status"].filter(Boolean);
      if (miss.length) out.push({ ...base, key: t.id + "m", category: "Master record gaps", detail: miss.join(", "), tab: "details" });
      const fs = app.filings.filter((f) => f.ticket_uuid === t.id);
      if (!fs.some((f) => f.kind === "limits")) out.push({ ...base, key: t.id + "l", category: "No LIMITS decision", detail: "Add to LIMITS queue or confirm it isn’t needed", tab: "limits" });
      if (!fs.some((f) => f.kind === "claim")) out.push({ ...base, key: t.id + "c", category: "No Claims decision", detail: "Add to Claims queue or confirm it isn’t needed", tab: "claim" });
    }
    for (const f of app.filings) {
      if (!["INCOMPLETE", "NEEDS REVIEW"].includes(f.status)) continue;
      const missing = f.answers.filter((a) => !a.value).map((a) => a.label);
      const base = { ticketUuid: f.ticket_uuid, record_key: f.record_key, opened_on: f.opened_on, opened_time: f.opened_time, order_number: f.order_number, customer_contact: f.customer_contact, tab: f.kind, filingId: f.id, status: f.status };
      if (missing.length) out.push({ ...base, key: f.id + "a", category: "Filing answers missing", detail: `${f.kind === "claim" ? "Claims" : "LIMITS"}: ${missing.join(", ")}` });
      if (f.status === "NEEDS REVIEW") {
        const why = f.review_state === "NEEDS REVIEW" ? "flagged for review" : f.kind === "claim" && f.claim_eligibility !== "CONFIRMED" ? "claim eligibility not confirmed" : "open data conflict on a form field";
        out.push({ ...base, key: f.id + "r", category: "Needs review", detail: `${f.kind === "claim" ? "Claims" : "LIMITS"}: ${why}` });
      }
    }
    return out;
  }, [app.tickets, app.filings]);
  const counts = Object.fromEntries(CATS.map((c) => [c, gaps.filter((g) => g.category === c).length]));
  const rows = sortRows(gaps.filter((g) => (cat ? g.category === cat : !g.category.startsWith("No ")) && matches(g, q, [...SEARCH_KEYS, "detail"])), "oldest");

  return (
    <>
      <div className="stats">
        {CATS.map((c) => <div key={c} className={"stat click"} style={cat === c ? { borderColor: "#146b71" } : {}} onClick={() => setCat(cat === c ? "" : c)}><span className="muted">{c}</span><strong>{counts[c]}</strong></div>)}
      </div>
      <div className="toolbar">
        <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Filing gaps, reviews and master gaps</option>{CATS.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <p className="muted">{rows.length} items · missing information is never guessed — fill it from the source or leave it unknown.</p>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Ticket</th><th>Opened</th><th>Order #</th><th>Customer</th><th>Category</th><th>What’s missing</th><th /></tr></thead>
          <tbody>{rows.map((g) => (
            <tr key={g.key}>
              <td><b>{g.record_key}</b></td><td>{fmtDate(g.opened_on)}</td><td>{g.order_number || "—"}</td>
              <td><span className="truncate">{g.customer_contact || "—"}</span></td>
              <td>{g.status ? <StatusPill s={g.status} /> : null} {g.category}</td>
              <td style={{ whiteSpace: "normal", minWidth: 260 }}>{g.detail}</td>
              <td><button className="small" onClick={() => app.open(g.ticketUuid, g.tab, g.filingId)}>Fix</button></td>
            </tr>))}
          </tbody>
        </table>
      </div>
    </>
  );
}
