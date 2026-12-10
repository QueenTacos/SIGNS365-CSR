"use client";
import { useState } from "react";
import { rpc, newKey, ApiError } from "@/lib/api";
import type { Answer, FilingRow, Ticket } from "@/lib/types";
import { suggestFault, suggestProducts, suggestResolution } from "@/lib/suggest";
import { FieldInput, StatusPill, copyText, toInput, useApp, money } from "./ui";

const EXTRA: Record<string, string[]> = {
  products: ["custom_product"],
  claim_issue: ["claim_issue_other"],
  approval: ["approval_initials"],
};

export function FilingPanel({ ticket, kind, filingId, onNavigate }: {
  ticket: Ticket; kind: "claim" | "limits"; filingId?: string; onNavigate: (ticketUuid: string, filingId: string) => void;
}) {
  const app = useApp();
  const list = app.filings.filter((f) => f.ticket_uuid === ticket.id && f.kind === kind).sort((a, b) => a.seq - b.seq);
  const [selId, setSelId] = useState<string | undefined>(filingId || list[0]?.id);
  const f = list.find((x) => x.id === selId) || list[0];
  const [edit, setEdit] = useState<{ a: Answer; value: Record<string, string | string[]> } | null>(null);
  const [busy, setBusy] = useState(false);
  const name = kind === "claim" ? "FedEx Claims" : "LIMITS";
  const url = (kind === "claim" ? app.refs.settings.claims_form_url : app.refs.settings.limits_form_url) as string | null;

  const fail = async (e: unknown) => {
    const err = e as ApiError;
    app.notify(err.message, true);
    if (err.code === "STALE_VERSION") await app.reload();
  };

  const addFiling = async () => {
    if (list.length && !(await app.confirm({ title: `Add another ${name} filing?`, body: <p>This ticket already has {list.length} {name} filing(s). Add a separate one only if the official practice requires a second form (for example, a different material).</p> }))) return;
    try {
      const r = await rpc("create_filing", { p_ticket: ticket.id, p_kind: kind, p_idem: newKey() });
      await app.reload(); setSelId(r.id); app.notify(`Added to ${name} queue`);
    } catch (e) { fail(e); }
  };

  if (!f) {
    return (
      <div className="panel">
        <h3>No {name} filing on this ticket</h3>
        <p>Closing a ticket never creates or implies a filing. Add it to the queue only if a {name} form is required.</p>
        {app.canWrite && <button className="primary" onClick={addFiling}>Add to {name} queue</button>}
      </div>
    );
  }

  const mat = f.raw?.material_type || ticket.material_type;
  const suggestion = (a: Answer): string | null => {
    if (a.value) return null;
    if (a.field === "products") { const s = suggestProducts(mat, ticket.material); return s.length ? s.join("; ") : null; }
    if (a.field === "fault") return suggestFault(ticket.fault);
    if (a.field === "limits_resolution") return suggestResolution(ticket.resolution);
    if (a.field === "reprint_refund_value" && ticket.limits_value != null) return money(ticket.limits_value);
    return null;
  };
  const optionList = (a: Answer): string[] | null => {
    if (!a.options) return null;
    if (a.options === "material") return app.refs.materials.map((m) => m.code);
    if (a.options === "products") return mat ? app.refs.catalog[mat] || [] : null;
    return app.refs.options[a.options] || null;
  };
  const isSelected = (a: Answer, o: string) => {
    const v = a.value || "";
    return v.split("; ").some((p) => p === o || p.startsWith(o + ": "));
  };

  const startEdit = (a: Answer, sugg?: string | null) => {
    const ent = a.entity === "ticket" ? "ticket" : "filing";
    const src: Record<string, any> = ent === "ticket" ? ticket : f.raw;
    const fields = [a.field, ...(ent === "filing" ? EXTRA[a.field] || [] : [])];
    const value: Record<string, string | string[]> = {};
    for (const fld of fields) {
      const def = app.refs.fieldDefs.find((d) => d.entity === ent && d.field === fld)!;
      value[fld] = toInput(def, src[fld]);
    }
    if (sugg) {
      const def = app.refs.fieldDefs.find((d) => d.entity === ent && d.field === a.field)!;
      value[a.field] = def.ftype === "products" || def.ftype === "list_array" ? sugg.split("; ") : sugg;
    }
    setEdit({ a, value });
  };

  const saveEdit = async () => {
    if (!edit) return;
    const ent = edit.a.entity === "ticket" ? "ticket" : "filing";
    const rec: Record<string, any> = ent === "ticket" ? ticket : f.raw;
    const changes: Record<string, unknown> = {}, clear: string[] = [], zeros: string[] = [];
    for (const [k, v] of Object.entries(edit.value)) {
      const def = app.refs.fieldDefs.find((d) => d.entity === ent && d.field === k)!;
      const cur = toInput(def, rec[k]);
      if (JSON.stringify(cur) === JSON.stringify(v)) continue;
      const empty = Array.isArray(v) ? !v.length : !String(v).trim();
      if (empty) clear.push(k); else changes[k] = v;
      if (def.ftype === "money" && !empty && Number(v) === 0) zeros.push(k);
    }
    if (!Object.keys(changes).length && !clear.length) { setEdit(null); return; }
    if (clear.length && !(await app.confirm({ title: "Remove saved value?", body: <p>Remove the saved value for {clear.join(", ")}? It stays in the audit history.</p>, danger: true, ok: "Remove" }))) return;
    if (zeros.length && !(await app.confirm({ title: "Confirm $0.00", body: <p>Blank means unknown. Is <b>0.00</b> really correct?</p>, ok: "Yes, zero" }))) return;
    setBusy(true);
    try {
      // Changing MATERIAL on a filing with products: also clear products if they no longer fit.
      if (edit.a.field === "material_type" && ent === "filing" && f.raw.products?.length && changes.material_type && changes.material_type !== mat) {
        if (!(await app.confirm({ title: "Clear products?", body: <p>Changing MATERIAL clears the current product selections ({f.raw.products.join(", ")}).</p>, ok: "Change material" }))) { setBusy(false); return; }
        clear.push("products", "custom_product");
      }
      await rpc("update_record", {
        p_entity: ent, p_id: rec.id, p_expected_version: rec.version, p_changes: changes,
        p_clear: clear, p_confirm_zero: zeros, p_reason: `Edited from ${name} filing view`, p_idem: newKey(),
      });
      await app.reload(); setEdit(null); app.notify("Field updated");
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const setState = async (state: string, title: string, needReason = false) => {
    let reason = "";
    if (needReason) {
      reason = prompt("Reason for reopening (required):") || "";
      if (!reason.trim()) return;
    } else if (!(await app.confirm({ title }))) return;
    try {
      await rpc("set_filing_state", { p_filing: f.id, p_expected_version: f.version, p_state: state, p_confirm: true, p_reason: reason || title });
      await app.reload(); app.notify("Status updated");
    } catch (e) { fail(e); }
  };

  const markFiled = async () => {
    const displayed = f.answers.map((a) => ({ label: a.label, value: a.value }));
    const ok = await app.confirm({
      title: `Record ${name} as filed`,
      body: (
        <div>
          <p>Only continue if you have <b>already submitted</b> the official Microsoft Form. This saves an exact, unchangeable copy of these answers:</p>
          <div className="history">{f.answers.map((a) => `${a.n}. ${a.label}: ${a.value}`).join("\n")}</div>
        </div>
      ),
      requireCheck: `I submitted the official ${name} form for order ${f.order_number}.`,
      ok: "Mark as filed",
    });
    if (!ok) return;
    try {
      const r = await rpc("mark_filed", { p_filing: f.id, p_expected_version: f.version, p_displayed_answers: displayed, p_confirm: true, p_idem: newKey() });
      await app.reload();
      app.notify(`${name} filing recorded`);
      if (r.next_filing_id) {
        const next = app.filings.find((x) => x.id === r.next_filing_id);
        if (await app.confirm({ title: "Filing recorded", body: <p>Open the next oldest outstanding {name} record{next ? ` (ticket ${next.record_key})` : ""}?</p>, ok: "Open next" })) {
          const n = next || (await (await import("@/lib/api")).loadFilings()).find((x) => x.id === r.next_filing_id);
          if (n) onNavigate(n.ticket_uuid, n.id);
        }
      }
    } catch (e) { fail(e); }
  };

  const total = kind === "claim" && f.answers[5]?.value && f.answers[6]?.value
    ? (Number(f.answers[5].value) + Number(f.answers[6].value)).toFixed(2) : null;
  const filed = f.status === "FILED";
  const editDefFor = (fld: string) => app.refs.fieldDefs.find((d) => d.entity === (edit!.a.entity === "ticket" ? "ticket" : "filing") && d.field === fld)!;

  return (
    <div>
      <div className="tools" style={{ justifyContent: "space-between", marginBottom: 10 }}>
        <div className="tools">
          <StatusPill s={f.status} /> <small>{f.answered}/10 answers</small>
          {f.legacy_status && <small>· legacy: {f.legacy_status}</small>}
        </div>
        <div className="tools">
          {list.length > 1 && (
            <select value={f.id} onChange={(e) => { setSelId(e.target.value); setEdit(null); }} style={{ width: "auto" }}>
              {list.map((x) => <option key={x.id} value={x.id}>{name} filing #{x.seq} · {x.status}</option>)}
            </select>
          )}
          {app.canWrite && <button className="small" onClick={addFiling}>+ Another {name} filing</button>}
        </div>
      </div>

      {filed && <div className="notice">Recorded as filed {f.filed_at ? new Date(f.filed_at).toLocaleString() : "(date unknown — imported history)"}{f.filed_by_label ? ` by ${f.filed_by_label}` : ""}. Current answers can differ from the filed copy; see History.</div>}
      {kind === "claim" && !filed && f.claim_eligibility !== "CONFIRMED" && (
        <div className="notice warn">
          <b>Claim eligibility needs confirmation.</b> Internal fault: “{ticket.fault || "not recorded"}”.
          FedEx responsibility is never assumed. {app.canWrite && <>
            <button className="small" onClick={async () => {
              if (!(await app.confirm({ title: "Confirm claim eligibility", body: <p>Confirm this shipment qualifies for a FedEx claim (carrier responsibility, not customer or production error).</p>, requireCheck: "I confirmed this is eligible for a FedEx claim." }))) return;
              try { await rpc("update_record", { p_entity: "filing", p_id: f.id, p_expected_version: f.version, p_changes: { claim_eligibility: "CONFIRMED" }, p_reason: "Confirmed claim eligibility", p_idem: newKey() }); await app.reload(); } catch (e) { fail(e); }
            }}>Confirm eligible</button>
            <button className="small" onClick={() => setState("NOT APPLICABLE", "Mark this claim NOT APPLICABLE (not eligible)?")}>Not eligible</button></>}
        </div>
      )}
      {f.review_state === "NEEDS REVIEW" && <div className="notice warn">Flagged for review. {app.canWrite && <button className="small" onClick={() => setState("ACTIVE", "Clear the review flag?")}>Clear flag</button>}</div>}

      <div className="answers">
        {f.answers.map((a) => {
          const opts = optionList(a);
          const sugg = suggestion(a);
          return (
            <div key={a.n} className={"answer" + (a.value ? "" : " missing")}>
              <span className="muted">{a.n}. {a.label}</span>
              <div>
                <b className={a.value ? "" : "warning"}>{a.value || "NEEDS REVIEW"}</b>
                {a.from === "ticket" && a.value && <small style={{ display: "block" }}>from master record</small>}
                {sugg && <small style={{ display: "block" }} className="warning">Suggested: {sugg} (verify){app.canWrite && <> · <a href="#" onClick={(e) => { e.preventDefault(); startEdit(a, sugg); }}>review</a></>}</small>}
                {opts && <div className="choices">Form choices: {opts.map((o, i) => <span key={o}>{i ? " · " : ""}<span className={isSelected(a, o) ? "sel" : ""}>{o}</span></span>)}</div>}
              </div>
              <div className="tools">
                {a.value && <button className="small" onClick={() => copyText(a.value!, app.notify)}>Copy</button>}
                {app.canWrite && <button className="small" onClick={() => startEdit(a)}>Edit</button>}
              </div>
            </div>
          );
        })}
      </div>

      {edit && (
        <div className="panel" style={{ marginTop: 14 }}>
          <h3>Update {edit.a.label}{edit.a.entity === "ticket" ? " (master record)" : ""}</h3>
          {Object.keys(edit.value).map((fld) => {
            const d = editDefFor(fld);
            return (
              <div className="field" key={fld} style={{ marginTop: 8 }}>
                <label>{d.label}</label>
                <FieldInput def={d} refs={app.refs} material={(edit.value.material_type as string) || mat} value={edit.value[fld]}
                  onChange={(v) => setEdit((s) => s && ({ ...s, value: { ...s.value, [fld]: v } }))} autoFocus={fld === edit.a.field} />
              </div>
            );
          })}
          {edit.a.field === "approval" && <small>Choose ME only if you personally made the decision. Otherwise choose Other and enter the approver’s initials.</small>}
          {edit.a.n === 7 && kind === "claim" && <small>Actual FedEx shipping cost — not what the customer was charged.</small>}
          <div className="tools" style={{ marginTop: 10 }}>
            <button className="primary" disabled={busy} onClick={saveEdit}>Save field</button>
            <button onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}

      {total && <p><strong>Combined product + actual shipping: ${total}</strong> <small>Informational only — not an approved payout.</small></p>}

      <div className="tools" style={{ marginTop: 16 }}>
        <button onClick={() => copyText(f.answers.map((a) => `${a.n}. ${a.label}: ${a.value || "NEEDS REVIEW"}`).join("\n"), app.notify)}>Copy all answers</button>
        {url ? <a href={url} target="_blank" rel="noopener noreferrer"><button>Open official form ↗</button></a> : <button disabled title="Set the link in Settings">Official {name} link not set</button>}
        {app.canWrite && (filed
          ? <button onClick={() => setState("ACTIVE", "Reopen", true)}>Reopen review</button>
          : <>
              <button className="primary" disabled={f.status !== "READY TO FILE"} onClick={markFiled} title={f.status !== "READY TO FILE" ? "All 10 answers (and claim eligibility) are required first" : ""}>Mark as filed</button>
              {f.status !== "NOT APPLICABLE"
                ? <button onClick={() => setState("NOT APPLICABLE", `Confirm this ${name} filing is not applicable?`)}>Not applicable</button>
                : <button onClick={() => setState("ACTIVE", "Return this filing to the queue?")}>Return to queue</button>}
              {f.review_state === "ACTIVE" && <button onClick={() => setState("NEEDS REVIEW", "Flag this filing for review?")}>Flag for review</button>}
            </>)}
      </div>
      <p className="muted">Nothing is submitted automatically. Mark as filed only after you submit the official work form.</p>
    </div>
  );
}

export type { FilingRow };
