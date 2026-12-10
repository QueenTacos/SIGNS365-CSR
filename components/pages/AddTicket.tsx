"use client";
import { useState } from "react";
import { rpc, newKey, ApiError } from "@/lib/api";
import { extractFromText, type Suggestion } from "@/lib/paste";
import { FieldInput, diffForm, saveWithChecks, toInput, useApp } from "../ui";

const QUICK = ["customer_contact", "opened_on", "opened_time", "ticket_status", "material_type", "material", "line_size_qty", "issue",
  "fault", "resolution", "affected_product_cost", "actual_shipping_cost", "customer_shipping", "original_tracking", "shipping_methods",
  "point_of_contact", "order_url"];

export function AddTicket() {
  const app = useApp();
  const defs = app.refs.fieldDefs.filter((d) => d.entity === "ticket" && QUICK.includes(d.field)).sort((a, b) => QUICK.indexOf(a.field) - QUICK.indexOf(b.field));
  const blank = () => Object.fromEntries(defs.map((d) => [d.field, toInput(d, null)]));
  const [ticketId, setTicketId] = useState(""), [orderOnly, setOrderOnly] = useState(false), [order, setOrder] = useState("");
  const [form, setForm] = useState<Record<string, string | string[]>>(blank);
  const [paste, setPaste] = useState(""), [sugg, setSugg] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(false);

  const existing = ticketId.trim() ? app.tickets.find((t) => t.ticket_id === ticketId.trim()) : undefined;
  const sameOrder = order.trim() ? app.tickets.filter((t) => t.order_number === order.trim()) : [];

  const applySugg = (s: Suggestion) => {
    if (s.field === "ticket_id") setTicketId(s.value);
    else if (s.field === "order_number") setOrder(s.value);
    else setForm((f) => ({ ...f, [s.field]: s.field === "shipping_methods" ? s.value.split("; ") : s.value }));
    setSugg((x) => x.filter((y) => y !== s));
  };

  const create = async () => {
    if (!orderOnly && !/^\d+$/.test(ticketId.trim())) { app.notify("Ticket ID must contain digits only.", true); return; }
    if (orderOnly && !/^\d+$/.test(order.trim())) { app.notify("An order-only record needs a digits-only order number.", true); return; }
    if (order.trim() && !/^\d+$/.test(order.trim())) { app.notify("Order number must contain digits only (leading zeros are kept).", true); return; }
    const diff = diffForm(defs, {}, form);
    setBusy(true);
    try {
      await saveWithChecks(app, defs, { ...diff, clear: [] }, async (zeros) => {
        const r = await rpc("create_ticket", {
          p_ticket_id: orderOnly ? null : ticketId.trim(), p_order_number: order.trim() || null,
          p_fields: diff.changes, p_confirm_zero: zeros, p_idem: newKey(),
        });
        await app.reload();
        app.notify(`Created ${r.record_key}`);
        setTicketId(""); setOrder(""); setForm(blank()); setPaste(""); setSugg([]);
        app.open(r.id);
      });
    } catch (e) {
      const err = e as ApiError;
      app.notify(err.message, true);
    } finally { setBusy(false); }
  };

  const label = (f: string) => f === "ticket_id" ? "Ticket #" : f === "order_number" ? "Order #" : app.refs.fieldDefs.find((d) => d.entity === "ticket" && d.field === f)?.label || f;

  return (
    <div className="row2" style={{ alignItems: "start" }}>
      <div className="panel">
        <h2>New ticket</h2>
        <div className="fields" style={{ marginTop: 12 }}>
          <div className="field">
            <label>Ticket # (digits)</label>
            <input value={ticketId} disabled={orderOnly} onChange={(e) => setTicketId(e.target.value)} inputMode="numeric" placeholder="e.g. 391900" />
            {existing && <small className="warning">Ticket {existing.ticket_id} already exists. <a href="#" onClick={(e) => { e.preventDefault(); app.open(existing.id); }}>Open it</a> — duplicates are never created.</small>}
          </div>
          <div className="field">
            <label>Original Order # (digits, leading zeros kept)</label>
            <input value={order} onChange={(e) => setOrder(e.target.value)} inputMode="numeric" placeholder="Unknown" />
            {sameOrder.length > 0 && <small>{sameOrder.length} other record(s) share this order — they stay separate.</small>}
          </div>
          <label className="field wide" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
            <input type="checkbox" checked={orderOnly} onChange={(e) => setOrderOnly(e.target.checked)} /> No ticket number yet — create an order-only record with its own ID
          </label>
          {defs.map((d) => (
            <div key={d.field} className={"field" + (["issue", "fault", "resolution", "line_size_qty", "order_url", "shipping_methods"].includes(d.field) ? " wide" : "")}>
              <label>{d.label}</label>
              <FieldInput def={d} refs={app.refs} value={form[d.field]} onChange={(v) => setForm((f) => ({ ...f, [d.field]: v }))} />
            </div>
          ))}
        </div>
        <p className="tools" style={{ marginTop: 12 }}>
          <button className="primary" disabled={busy || !!existing} onClick={create}>{busy ? "Creating…" : "Create ticket"}</button>
          <small>Leave anything you don’t know blank. Add LIMITS/Claims filings from the ticket afterwards.</small>
        </p>
      </div>
      <div className="panel">
        <h2>Assisted entry</h2>
        <p className="muted">Paste an email, order page or notes. CSR Desk picks out likely values for you to review — nothing is filled in until you click Use.</p>
        <textarea value={paste} onChange={(e) => setPaste(e.target.value)} style={{ minHeight: 160 }} placeholder="Paste text here…" />
        <p><button onClick={() => { const s = extractFromText(paste); setSugg(s); if (!s.length) app.notify("No recognizable values found"); }} disabled={!paste.trim()}>Find values</button></p>
        {sugg.map((s, i) => (
          <div key={i} className="history">
            <b>{label(s.field)}</b>: {s.value}{"\n"}<small>from: “{s.evidence}”</small>
            <div><button className="small" onClick={() => applySugg(s)}>Use</button> <button className="small" onClick={() => setSugg((x) => x.filter((y) => y !== s))}>Ignore</button></div>
          </div>
        ))}
        <div className="notice">For full AI-assisted updates, ChatGPT and Claude can use CSR Desk’s restricted AI actions (see Settings → AI access). They preview changes, you approve, and every change is audited.</div>
      </div>
    </div>
  );
}
