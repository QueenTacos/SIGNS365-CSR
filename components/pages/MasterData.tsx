"use client";
import { useMemo, useState } from "react";
import { rpc, newKey, ApiError } from "@/lib/api";
import { matches, sortRows, SEARCH_KEYS, type SortKey } from "@/lib/listing";
import type { FieldDef, Ticket } from "@/lib/types";
import { FieldInput, Modal, StatusPill, money, toInput, useApp } from "../ui";

export function MasterData() {
  const app = useApp();
  const defs = app.refs.fieldDefs.filter((d) => d.entity === "ticket" && d.editable).sort((a, b) => a.sort_order - b.sort_order);
  const [q, setQ] = useState(""), [sort, setSort] = useState<SortKey>("oldest"), [mat, setMat] = useState(""), [status, setStatus] = useState("");
  const [cell, setCell] = useState<{ id: string; field: string; value: string | string[] } | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  const [limit, setLimit] = useState(200);

  const rows = useMemo(() => {
    let r = app.tickets;
    if (mat) r = r.filter((t) => mat === "Unclassified" ? !t.material_type : t.material_type === mat);
    if (status) r = r.filter((t) => status === "No filing" ? !t.limits_status && !t.claim_status : (t.limits_status || "").includes(status) || (t.claim_status || "").includes(status));
    return sortRows(r.filter((t) => matches(t, q, SEARCH_KEYS)), sort, (t) => (t.affected_product_cost ?? t.limits_value ?? null) as number | null);
  }, [app.tickets, q, sort, mat, status]);

  const saveCell = async (t: Ticket, d: FieldDef) => {
    if (!cell) return;
    const cur = toInput(d, t[d.field]);
    const v = cell.value;
    if (JSON.stringify(cur) === JSON.stringify(v) || (!Array.isArray(v) && String(v).trim() === String(cur).trim())) { setCell(null); return; }
    const empty = Array.isArray(v) ? !v.length : !String(v).trim();
    if (empty && !(await app.confirm({ title: `Remove ${d.label}?`, body: <p>Remove the saved value “{String(cur)}” from ticket {t.record_key}? It stays in the audit history.</p>, danger: true, ok: "Remove" }))) return;
    const zero = d.ftype === "money" && !empty && Number(v) === 0;
    if (zero && !(await app.confirm({ title: "Confirm $0.00", body: <p>Blank means unknown. Is 0.00 correct?</p>, ok: "Yes, zero" }))) return;
    try {
      await rpc("update_record", {
        p_entity: "ticket", p_id: t.id, p_expected_version: t.version,
        p_changes: empty ? {} : { [d.field]: Array.isArray(v) ? v : String(v).trim() }, p_clear: empty ? [d.field] : [],
        p_confirm_zero: zero ? [d.field] : [], p_reason: "Spreadsheet edit", p_idem: newKey(),
      });
      setCell(null); await app.reload(); app.notify(`Saved ${d.label} · ${t.record_key}`);
    } catch (e) {
      const err = e as ApiError; app.notify(err.message, true);
      if (err.code === "STALE_VERSION") { setCell(null); await app.reload(); }
    }
  };

  const display = (d: FieldDef, v: unknown) => v === null || v === undefined || v === "" ? "" : d.ftype === "money" ? money(v) : Array.isArray(v) ? v.join("; ") : d.ftype === "time" ? String(v).slice(0, 5) : String(v);
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <>
      <div className="toolbar">
        <input placeholder="Search ticket, order, customer, material, tracking…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="oldest">Oldest first</option><option value="newest">Newest first</option><option value="ticket">Ticket #</option><option value="value">Highest value</option>
        </select>
        <select value={mat} onChange={(e) => setMat(e.target.value)}>
          <option value="">All materials</option>{app.refs.materials.map((m) => <option key={m.code}>{m.code}</option>)}<option>Unclassified</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All filing statuses</option>{["NEEDS REVIEW", "INCOMPLETE", "READY TO FILE", "FILED", "NOT APPLICABLE", "No filing"].map((s) => <option key={s}>{s}</option>)}
        </select>
        {app.canWrite && <button disabled={!sel.size} onClick={() => setBulk(true)}>Bulk edit ({sel.size})</button>}
        {sel.size > 0 && <button onClick={() => setSel(new Set())}>Clear selection</button>}
      </div>
      <p className="muted">{rows.length} records · click a cell to edit · Enter saves · Esc cancels</p>
      <div className="tablewrap grid">
        <table>
          <thead><tr>
            <th className="sticky"><input type="checkbox" aria-label="Select all shown" checked={rows.length > 0 && rows.slice(0, limit).every((r) => sel.has(r.id))}
              onChange={(e) => setSel(e.target.checked ? new Set(rows.slice(0, limit).map((r) => r.id)) : new Set())} /> Ticket</th>
            <th>LIMITS</th><th>Claims</th>
            {defs.map((d) => <th key={d.field}>{d.label}</th>)}
          </tr></thead>
          <tbody>
            {rows.slice(0, limit).map((t) => (
              <tr key={t.id}>
                <td className="sticky"><div className="cell" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="checkbox" checked={sel.has(t.id)} onChange={() => toggle(t.id)} aria-label={`Select ${t.record_key}`} />
                  <a href="#" onClick={(e) => { e.preventDefault(); app.open(t.id); }}><b>{t.ticket_id || t.record_key}</b></a>
                </div></td>
                <td><div className="cell"><StatusPill s={t.limits_status} /></div></td>
                <td><div className="cell"><StatusPill s={t.claim_status} /></div></td>
                {defs.map((d) => {
                  const editing = cell && cell.id === t.id && cell.field === d.field;
                  if (editing) {
                    return (
                      <td key={d.field} style={{ minWidth: d.ftype === "list_array" ? 220 : 160 }}>
                        <FieldInput def={d} refs={app.refs} value={cell.value} autoFocus
                          onChange={(v) => setCell((c) => c && ({ ...c, value: v }))}
                          onKeyDown={(e) => { if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement && e.shiftKey)) { e.preventDefault(); saveCell(t, d); } if (e.key === "Escape") setCell(null); }} />
                        <div className="tools" style={{ padding: 4 }}><button className="small primary" onClick={() => saveCell(t, d)}>Save</button><button className="small" onClick={() => setCell(null)}>Cancel</button></div>
                      </td>
                    );
                  }
                  const v = display(d, t[d.field]);
                  return (
                    <td key={d.field}>
                      <div className={"cell" + (v ? "" : " empty")} title={v}
                        onClick={() => app.canWrite && setCell({ id: t.id, field: d.field, value: toInput(d, t[d.field]) })}>{v || "—"}</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && <p><button onClick={() => setLimit((l) => l + 200)}>Show more ({rows.length - limit} remaining)</button></p>}
      {bulk && <BulkEdit ids={[...sel]} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setSel(new Set()); }} />}
    </>
  );
}

function BulkEdit({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const app = useApp();
  const defs = app.refs.fieldDefs.filter((d) => d.entity === "ticket" && d.editable && d.field !== "order_number").sort((a, b) => a.sort_order - b.sort_order);
  const [field, setField] = useState(defs[0].field);
  const def = defs.find((d) => d.field === field)!;
  const [value, setValue] = useState<string | string[]>(toInput(def, null));
  const [mode, setMode] = useState<"fill" | "overwrite">("fill");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const tickets = app.tickets.filter((t) => ids.includes(t.id));
  const empty = Array.isArray(value) ? !value.length : !String(value).trim();
  const fmt = (v: unknown) => v === null || v === undefined || v === "" ? "—" : Array.isArray(v) ? v.join("; ") : def.ftype === "money" ? money(v) : String(v);
  const preview = tickets.map((t) => {
    const cur = t[field];
    const has = !(cur === null || cur === undefined || (Array.isArray(cur) && !cur.length));
    const nv = Array.isArray(value) ? value : String(value).trim();
    const same = JSON.stringify(toInput(def, cur)) === JSON.stringify(value);
    const action = empty ? "skip" : same ? "same" : has && mode === "fill" ? "keep" : "change";
    return { t, cur, nv, action };
  });
  const changing = preview.filter((p) => p.action === "change");

  const apply = async () => {
    const zero = def.ftype === "money" && Number(value) === 0;
    if (zero && !(await app.confirm({ title: "Confirm $0.00", body: <p>Set {def.label} to 0.00 on {changing.length} records?</p>, ok: "Yes, zero" }))) return;
    if (!(await app.confirm({ title: `Apply to ${changing.length} records?`, body: <p>{def.label} → <b>{fmt(value)}</b>. All records save together or none do. Every change is audited and can be undone.</p>, ok: "Apply bulk edit" }))) return;
    setBusy(true);
    try {
      const items = changing.map((p) => ({ entity: "ticket", id: p.t.id, expected_version: p.t.version, changes: { [field]: p.nv }, confirm_zero: zero ? [field] : [] }));
      const r = await rpc("bulk_update", { p_items: items, p_reason: reason || def.label, p_idem: newKey() });
      await app.reload(); app.notify(`Bulk edit saved on ${r.count} records`); onDone();
    } catch (e) { const err = e as ApiError; app.notify(err.message, true); if (err.code === "STALE_VERSION") await app.reload(); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={`Bulk edit · ${ids.length} selected`} onClose={onClose} wide>
      <div className="row2">
        <div className="field"><label>Field</label>
          <select value={field} onChange={(e) => { setField(e.target.value); const nd = defs.find((d) => d.field === e.target.value)!; setValue(toInput(nd, null)); }}>
            {defs.map((d) => <option key={d.field} value={d.field}>{d.label}</option>)}
          </select></div>
        <div className="field"><label>New value</label><FieldInput def={def} refs={app.refs} value={value} onChange={setValue} /></div>
        <div className="field"><label>Existing values</label>
          <select value={mode} onChange={(e) => setMode(e.target.value as "fill" | "overwrite")}>
            <option value="fill">Only fill records where it is unknown (keep existing)</option>
            <option value="overwrite">Overwrite existing values too</option>
          </select></div>
        <div className="field"><label>Reason (for audit)</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Verified from order pages" /></div>
      </div>
      <h3 style={{ marginTop: 14 }}>Preview · {changing.length} will change</h3>
      <div className="tablewrap" style={{ maxHeight: 320 }}>
        <table><thead><tr><th>Ticket</th><th>Current</th><th>New</th><th>Result</th></tr></thead>
          <tbody>{preview.map((p) => (
            <tr key={p.t.id}><td>{p.t.record_key}</td><td>{fmt(p.cur)}</td><td>{p.action === "change" ? <b>{fmt(p.nv)}</b> : "—"}</td>
              <td>{p.action === "change" ? <span className="pill warn">change</span> : p.action === "keep" ? <span className="pill">kept (has value)</span> : p.action === "same" ? <span className="pill">already set</span> : <span className="pill">no value entered</span>}</td></tr>
          ))}</tbody></table>
      </div>
      <p className="muted">Blank values never overwrite. To remove a value, edit the record individually.</p>
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !changing.length} onClick={apply}>Apply to {changing.length} records</button></div>
    </Modal>
  );
}
