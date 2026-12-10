"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { FieldDef, FilingRow, Refs, Ticket } from "@/lib/types";

export type Page =
  | "Dashboard" | "Master Data" | "Add Ticket" | "LIMITS" | "Claims" | "Filed" | "Closed Tickets"
  | "Missing Data" | "Data Review" | "AI Activity" | "Import / Export" | "Analytics" | "Settings";

export type Ctx = {
  refs: Refs;
  tickets: Ticket[];
  filings: FilingRow[];
  role: "owner" | "editor" | "viewer";
  email: string;
  canWrite: boolean;
  env: string;
  reload: () => Promise<void>;
  notify: (msg: string, bad?: boolean) => void;
  confirm: (opts: ConfirmOpts) => Promise<boolean>;
  open: (ticketUuid: string, tab?: string, filingId?: string) => void;
  go: (p: Page) => void;
};
export const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error("no app context");
  return c;
};

export type ConfirmOpts = { title: string; body?: ReactNode; ok?: string; danger?: boolean; requireCheck?: string };

export function ConfirmModal({ opts, done }: { opts: ConfirmOpts; done: (v: boolean) => void }) {
  const [checked, setChecked] = useState(false);
  return (
    <div className="modalwrap" role="dialog" aria-modal="true" onKeyDown={(e) => e.key === "Escape" && done(false)}>
      <div className="modal">
        <h2>{opts.title}</h2>
        {opts.body && <div>{opts.body}</div>}
        {opts.requireCheck && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12, fontWeight: 600 }}>
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>{opts.requireCheck}</span>
          </label>
        )}
        <div className="actions">
          <button onClick={() => done(false)}>Cancel</button>
          <button className={opts.danger ? "danger" : "primary"} disabled={!!opts.requireCheck && !checked} onClick={() => done(true)} autoFocus>
            {opts.ok || "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="modalwrap" role="dialog" aria-modal="true" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={"modal" + (wide ? " wide" : "")}>
        <div className="tools" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button onClick={onClose}>Close ✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StatusPill({ s }: { s: string | null | undefined }) {
  if (!s) return <span className="pill">—</span>;
  const cls = /FILED|READY|Closed/i.test(s) ? "good" : /INCOMPLETE|NEEDS/i.test(s) ? "warn" : /NOT APPLICABLE/.test(s) ? "info" : "";
  return <span className={"pill " + cls}>{s}</span>;
}

export async function copyText(t: string, notify: (m: string, bad?: boolean) => void) {
  try {
    await navigator.clipboard.writeText(t);
    notify("Copied");
  } catch {
    const a = document.createElement("textarea");
    a.value = t; document.body.appendChild(a); a.select();
    const ok = document.execCommand("copy"); a.remove();
    notify(ok ? "Copied" : "Copy unavailable; select the text manually.", !ok);
  }
}

export const money = (v: unknown) => (v === null || v === undefined || v === "" ? "" : Number(v).toFixed(2));

/** Turn a stored value into the editable string shown in an input. */
export function toInput(def: FieldDef, v: unknown): string | string[] {
  if (v === null || v === undefined) return def.ftype === "list_array" || def.ftype === "products" ? [] : "";
  if (Array.isArray(v)) return v as string[];
  if (def.ftype === "money") return Number(v).toFixed(2);
  if (def.ftype === "time") return String(v).slice(0, 5);
  if (def.ftype === "bool") return v ? "true" : "false";
  return String(v);
}

const LONG = new Set(["issue", "fault", "resolution", "line_size_qty", "notes", "description"]);

export function FieldInput({ def, value, onChange, refs, material, id, autoFocus, onKeyDown }: {
  def: FieldDef; value: string | string[]; onChange: (v: string | string[]) => void; refs: Refs;
  material?: string | null; id?: string; autoFocus?: boolean; onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const common = { id, autoFocus, onKeyDown };
  if (def.ftype === "list" || def.ftype === "material" || def.ftype === "bool") {
    const opts = def.ftype === "material" ? refs.materials.map((m) => m.code)
      : def.ftype === "bool" ? ["true", "false"] : refs.options[def.list_name || ""] || [];
    const v = value as string;
    const all = v && !opts.includes(v) ? [v, ...opts] : opts;
    return (
      <select {...common} value={v} onChange={(e) => onChange(e.target.value)}>
        <option value="">Unknown</option>
        {all.map((o) => <option key={o} value={o}>{def.ftype === "bool" ? (o === "true" ? "Yes" : "No") : o}</option>)}
      </select>
    );
  }
  if (def.ftype === "list_array" || def.ftype === "products") {
    const opts = def.ftype === "products" ? (material ? refs.catalog[material] || [] : []) : refs.options[def.list_name || ""] || [];
    const sel = (value as string[]) || [];
    if (def.ftype === "products" && !material) return <p className="warning">Select MATERIAL first — products depend on it.</p>;
    return (
      <div className="checks">
        {opts.map((o) => (
          <label key={o}>
            <input type="checkbox" checked={sel.includes(o)}
              onChange={(e) => onChange(e.target.checked ? [...sel, o] : sel.filter((x) => x !== o))} />
            {o}
          </label>
        ))}
        {sel.filter((s) => !opts.includes(s)).map((s) => <span key={s} className="pill bad">{s} (not valid)</span>)}
      </div>
    );
  }
  if (LONG.has(def.field)) return <textarea {...common} value={value as string} onChange={(e) => onChange(e.target.value)} placeholder="Unknown" />;
  const type = def.ftype === "date" ? "date" : def.ftype === "time" ? "time" : def.ftype === "url" ? "url" : "text";
  return (
    <input {...common} type={type} value={value as string} placeholder="Unknown"
      inputMode={def.ftype === "money" || def.ftype === "decimal" ? "decimal" : def.ftype === "digits" || def.ftype === "posint" ? "numeric" : undefined}
      onChange={(e) => onChange(e.target.value)} />
  );
}

/** Compare form state to the record. Returns changes, explicit clears and zero amounts needing confirmation. */
export function diffForm(defs: FieldDef[], record: Record<string, unknown>, form: Record<string, string | string[]>) {
  const changes: Record<string, unknown> = {}, clear: string[] = [], zeros: string[] = [];
  for (const d of defs) {
    if (!(d.field in form)) continue;
    const cur = toInput(d, record[d.field]);
    const nv = form[d.field];
    const same = Array.isArray(nv) ? JSON.stringify(nv) === JSON.stringify(cur) : String(nv).trim() === String(cur).trim();
    if (same) continue;
    const empty = Array.isArray(nv) ? nv.length === 0 : String(nv).trim() === "";
    if (empty) clear.push(d.field);
    else {
      changes[d.field] = Array.isArray(nv) ? nv : String(nv).trim();
      if (d.ftype === "money" && Number(String(nv).trim()) === 0) zeros.push(d.field);
    }
  }
  return { changes, clear, zeros };
}

/** Standard save flow: confirm clears and zeros, call the RPC, explain errors. */
export async function saveWithChecks(app: Ctx, defs: FieldDef[], diff: ReturnType<typeof diffForm>, doSave: (zeros: string[]) => Promise<void>) {
  const label = (f: string) => defs.find((d) => d.field === f)?.label || f;
  if (!Object.keys(diff.changes).length && !diff.clear.length) { app.notify("No changes"); return false; }
  if (diff.clear.length && !(await app.confirm({
    title: "Remove existing information?",
    body: <p>These fields have saved values and you left them blank: <b>{diff.clear.map(label).join(", ")}</b>. Remove the saved values? (The old values stay in the audit history.)</p>,
    ok: "Remove values", danger: true,
  }))) return false;
  if (diff.zeros.length && !(await app.confirm({
    title: "Confirm $0.00",
    body: <p>A blank amount means unknown. Confirm these are really <b>0.00</b>: {diff.zeros.map(label).join(", ")}</p>,
    ok: "Yes, zero is correct",
  }))) return false;
  await doSave(diff.zeros);
  return true;
}
