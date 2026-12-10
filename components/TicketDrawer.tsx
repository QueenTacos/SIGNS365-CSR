"use client";
import { useEffect, useState } from "react";
import { loadTicketDetail, rpc, newKey, ApiError } from "@/lib/api";
import { fmtDate } from "@/lib/dates";
import { RecordForm } from "./RecordForm";
import { FilingPanel } from "./FilingPanel";
import { FieldInput, Modal, StatusPill, diffForm, money, saveWithChecks, toInput, useApp } from "./ui";

type Detail = Awaited<ReturnType<typeof loadTicketDetail>>;

export function TicketDrawer({ ticketUuid, initialTab, initialFiling, onClose }: {
  ticketUuid: string; initialTab: string; initialFiling?: string; onClose: () => void;
}) {
  const app = useApp();
  const [tab, setTab] = useState(initialTab);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [sub, setSub] = useState<{ entity: string; record?: any } | null>(null);
  const t = app.tickets.find((x) => x.id === ticketUuid);

  const refresh = async () => {
    if (!t) return;
    try { setDetail(await loadTicketDetail(t.id, t.record_key, t.ticket_id, t.order_number)); }
    catch (e) { app.notify((e as Error).message, true); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh(); }, [ticketUuid, t?.version, app.filings]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !sub && onClose();
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose, sub]);

  if (!t) return null;
  const url = t.order_url && /^https?:\/\//.test(t.order_url) ? t.order_url : null;

  const appendNote = async () => {
    if (!note.trim()) return;
    try {
      await rpc("append_note", { p_ticket: t.id, p_body: note, p_idem: newKey() });
      setNote(""); await app.reload(); await refresh(); app.notify("Note added");
    } catch (e) { app.notify((e as Error).message, true); }
  };

  const undo = async (a: any) => {
    if (!(await app.confirm({ title: "Undo this change?", body: <p>This creates a new audited change restoring the previous values. Nothing is deleted.</p>, ok: "Undo" }))) return;
    try { await rpc("revert_audit", { p_audit_id: a.id, p_confirm: true }); await app.reload(); app.notify("Change undone"); }
    catch (e) { app.notify((e as ApiError).message, true); }
  };

  const resolveConflict = async (c: any) => {
    const r = prompt(`How was "${c.field}" resolved? (e.g. "Kept 70.00 per invoice")`);
    if (!r?.trim()) return;
    try { await rpc("resolve_conflict", { p_conflict: c.id, p_resolution: r }); await app.reload(); await refresh(); app.notify("Marked resolved"); }
    catch (e) { app.notify((e as Error).message, true); }
  };

  const tabs: [string, string][] = [["details", "Master record"], ["limits", "LIMITS"], ["claim", "Claims"], ["orders", "Order & shipments"], ["history", "History"]];
  const labelOf = (entity: string, f: string) => app.refs.fieldDefs.find((d) => d.entity === entity && d.field === f)?.label || f;
  const show = (v: unknown) => v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);

  return (
    <>
      <div className="shade" onClick={onClose} />
      <section className="drawer" role="dialog" aria-modal="true" aria-label={`Ticket ${t.record_key}`}>
        <header className="drawerhead">
          <div>
            <h2>{t.ticket_id ? `Ticket ${t.ticket_id}` : `Order-only record ${t.record_key}`}</h2>
            <small>{t.customer_contact || "No customer recorded"} · Order {t.order_number || "unknown"} · Opened {fmtDate(t.opened_on, t.opened_time)} · v{t.version}</small>
          </div>
          <div className="tools">
            {url && <a href={url} target="_blank" rel="noopener noreferrer">Original order ↗</a>}
            <button onClick={onClose}>Close ✕</button>
          </div>
        </header>
        <div className="drawerbody">
          <div className="tabs">
            {tabs.map(([v, l]) => <button key={v} className={tab === v ? "active" : ""} onClick={() => setTab(v)}>{l}{v === "limits" ? ` · ${t.limits_status || "—"}` : v === "claim" ? ` · ${t.claim_status || "—"}` : ""}</button>)}
          </div>

          {tab === "details" && (
            <>
              <div className="notice">Ticket status (open/closed) is independent of LIMITS and Claims filing. Blank fields mean unknown.
                {t.legacy_status && <> Legacy status from source: <b>{t.legacy_status}</b>.</>} {t.open_conflicts > 0 && <b className="warning"> {t.open_conflicts} open data conflict(s) — see History.</b>}</div>
              <RecordForm key={t.version} entity="ticket" record={t} onSaved={refresh} />
              {Object.keys(t.extra || {}).length > 0 && (
                <details style={{ marginTop: 12 }}><summary>Other source fields (preserved as imported)</summary><pre className="history">{JSON.stringify(t.extra, null, 2)}</pre></details>
              )}
              <h3 style={{ marginTop: 18 }}>Notes ({detail?.notes.length ?? "…"})</h3>
              {detail?.notes.length ? detail.notes.map((n) => (
                <div key={n.id} className="history"><small>{new Date(n.created_at).toLocaleString()} · {n.author_label || "—"}{n.source !== "ui" ? ` · ${n.source}` : ""}</small>{"\n"}{n.body}</div>
              )) : <p className="muted">No notes recorded.</p>}
              {app.canWrite && <>
                <label htmlFor="newNote" className="muted">Append a note (notes can’t be edited or deleted)</label>
                <textarea id="newNote" value={note} onChange={(e) => setNote(e.target.value)} placeholder="New ticket information…" />
                <p><button onClick={appendNote} disabled={!note.trim()}>Append note</button></p>
              </>}
            </>
          )}

          {(tab === "limits" || tab === "claim") && (
            <FilingPanel key={tab} ticket={t} kind={tab as "limits" | "claim"} filingId={initialFiling}
              onNavigate={(tid, fid) => app.open(tid, tab, fid)} />
          )}

          {tab === "orders" && (
            <>
              {!t.order_number && <div className="notice warn">No order number on this ticket yet. Add it on the Master record tab to record order lines and shipments.</div>}
              <SubTable title="Order lines" rows={detail?.lines || []} entity="order_line" cols={["line_number", "description", "size", "quantity", "billable_sqft", "billable_sqin", "unit_price", "line_total"]}
                onAdd={t.order_number ? () => setSub({ entity: "order_line" }) : undefined} onEdit={(r) => setSub({ entity: "order_line", record: r })} />
              <SubTable title="Affected lines (this ticket)" rows={(detail?.affected || []).map((a) => ({ ...a, line: detail?.lines.find((l) => l.id === a.order_line_id)?.line_number }))} entity="affected_line" cols={["line", "affected_qty", "notes"]}
                onAdd={detail?.lines.length ? () => setSub({ entity: "affected_line" }) : undefined} onEdit={(r) => setSub({ entity: "affected_line", record: r })} />
              <SubTable title="Shipments" rows={detail?.shipments || []} entity="shipment" cols={["tracking_number", "carrier", "service", "is_call_tag", "ship_date", "actual_cost", "customer_charge"]}
                onAdd={t.order_number ? () => setSub({ entity: "shipment" }) : undefined} onEdit={(r) => setSub({ entity: "shipment", record: r })} />
              <SubTable title="Resolutions" rows={detail?.resolutions || []} entity="resolution" cols={["resolution_type", "status", "amount", "shipping_waived", "decided_by", "decided_on"]}
                onAdd={() => setSub({ entity: "resolution" })} onEdit={(r) => setSub({ entity: "resolution", record: r })} />
              <p className="muted">Offered is not the same as completed: record the resolution status explicitly. Billable SQFT/SQIN come from the site, never from measurements.</p>
            </>
          )}

          {tab === "history" && detail && (
            <>
              <h3>Change history ({detail.audit.length})</h3>
              {detail.audit.map((a) => (
                <div key={a.id} className="history">
                  <small>#{a.id} · {new Date(a.at).toLocaleString()} · {a.actor_label || a.source} · {a.entity} · {a.action}{a.reverts_audit_id ? ` (undo of #${a.reverts_audit_id})` : ""}</small>{"\n"}
                  <b>{a.reason}</b>
                  {a.after && Object.keys(a.after).map((k) => (
                    <div key={k} className="diff">{labelOf(a.entity, k)}: <del>{show(a.before?.[k])}</del> → <ins>{show(a.after[k])}</ins></div>
                  ))}
                  {app.canWrite && a.action === "update" && ["ticket", "filing", "order_line", "shipment", "resolution", "affected_line"].includes(a.entity) &&
                    <button className="small" onClick={() => undo(a)}>Undo</button>}
                </div>
              ))}
              <h3 style={{ marginTop: 16 }}>Filed answer snapshots ({detail.snapshots.length})</h3>
              {detail.snapshots.map((s) => (
                <div key={s.id} className="history"><small>{new Date(s.filed_at).toLocaleString()} · {s.kind.toUpperCase()} · {s.filed_by_label}</small>{"\n"}
                  {(s.answers || []).map((x: any, i: number) => `${i + 1}. ${x.label}: ${x.value ?? ""}`).join("\n")}</div>
              ))}
              <h3 style={{ marginTop: 16 }}>Data conflicts ({detail.conflicts.length})</h3>
              {detail.conflicts.map((c) => (
                <div key={c.id} className="history"><b>{c.field}</b> · <StatusPill s={c.status === "OPEN" ? "NEEDS REVIEW" : "RESOLVED"} />{"\n"}
                  Selected: {c.selected_value ?? "—"}{"\n"}Alternatives: {c.alternatives ?? "—"}{c.resolution ? `\nResolution: ${c.resolution}` : ""}
                  {c.status === "OPEN" && app.canWrite && <div><button className="small" onClick={() => resolveConflict(c)}>Mark resolved</button></div>}
                </div>
              ))}
              <h3 style={{ marginTop: 16 }}>Original archived rows ({detail.raw.length})</h3>
              {detail.raw.map((r) => (
                <details key={r.id}><summary>{r.source_file} · {r.sheet} · row {r.row_number}</summary><pre className="history">{JSON.stringify(r.data, null, 2)}</pre></details>
              ))}
            </>
          )}
        </div>
      </section>
      {sub && (
        <SubEditor entity={sub.entity} record={sub.record} ticket={t} lines={detail?.lines || []}
          onClose={() => setSub(null)} onSaved={async () => { setSub(null); await refresh(); }} />
      )}
    </>
  );
}

function SubTable({ title, rows, entity, cols, onAdd, onEdit }: {
  title: string; rows: any[]; entity: string; cols: string[]; onAdd?: () => void; onEdit: (r: any) => void;
}) {
  const app = useApp();
  const label = (c: string) => c === "line" ? "Line #" : app.refs.fieldDefs.find((d) => d.entity === entity && d.field === c)?.label || c;
  const ftype = (c: string) => app.refs.fieldDefs.find((d) => d.entity === entity && d.field === c)?.ftype;
  return (
    <div style={{ marginBottom: 16 }}>
      <div className="tools" style={{ justifyContent: "space-between", marginBottom: 6 }}>
        <h3>{title} ({rows.length})</h3>
        {app.canWrite && onAdd && <button className="small" onClick={onAdd}>+ Add</button>}
      </div>
      {rows.length > 0 && (
        <div className="tablewrap"><table><thead><tr>{cols.map((c) => <th key={c}>{label(c)}</th>)}<th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>{cols.map((c) => <td key={c}>{r[c] === null || r[c] === undefined ? "—" : ftype(c) === "money" ? money(r[c]) : typeof r[c] === "boolean" ? (r[c] ? "Yes" : "No") : String(r[c])}</td>)}
              <td>{app.canWrite && <button className="small" onClick={() => onEdit(r)}>Edit</button>}</td></tr>
          ))}</tbody></table></div>
      )}
    </div>
  );
}

function SubEditor({ entity, record, ticket, lines, onClose, onSaved }: {
  entity: string; record?: any; ticket: any; lines: any[]; onClose: () => void; onSaved: () => void;
}) {
  const app = useApp();
  const [lineId, setLineId] = useState(lines[0]?.id || "");
  const titles: Record<string, string> = { order_line: "Order line", shipment: "Shipment", resolution: "Resolution", affected_line: "Affected line" };
  const defs = app.refs.fieldDefs.filter((d) => d.entity === entity && d.editable).sort((a, b) => a.sort_order - b.sort_order);
  const [form, setForm] = useState<Record<string, string | string[]>>(() => Object.fromEntries(defs.map((d) => [d.field, toInput(d, null)])));
  if (record) {
    return (
      <Modal title={`Edit ${titles[entity]}`} onClose={onClose}>
        <RecordForm entity={entity} record={record} onSaved={onSaved} />
      </Modal>
    );
  }
  const create = async () => {
    const parent: Record<string, unknown> = { ticket_uuid: ticket.id, order_number: ticket.order_number };
    if (entity === "affected_line") parent.order_line_id = lineId;
    const diff = diffForm(defs, {}, form);
    try {
      await saveWithChecks(app, defs, { ...diff, clear: [] }, async (zeros) => {
        await rpc("create_subrecord", { p_entity: entity, p_parent: parent, p_fields: diff.changes, p_confirm_zero: zeros, p_idem: newKey() });
        app.notify(`${titles[entity]} added`);
        onSaved();
      });
    } catch (e) { app.notify((e as Error).message, true); }
  };
  return (
    <Modal title={`Add ${titles[entity]}`} onClose={onClose}>
      <p className="muted">{entity !== "resolution" ? `Order ${ticket.order_number}` : `Ticket ${ticket.record_key}`}</p>
      {entity === "affected_line" && (
        <div className="field"><label>Order line</label>
          <select value={lineId} onChange={(e) => setLineId(e.target.value)}>{lines.map((l) => <option key={l.id} value={l.id}>Line {l.line_number || "?"} · {l.description || ""}</option>)}</select>
        </div>
      )}
      <div className="fields">
        {defs.map((d) => (
          <div className="field" key={d.field}><label>{d.label}</label>
            <FieldInput def={d} refs={app.refs} value={form[d.field]} onChange={(v) => setForm((f) => ({ ...f, [d.field]: v }))} />
          </div>
        ))}
      </div>
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={create}>Add</button></div>
    </Modal>
  );
}
