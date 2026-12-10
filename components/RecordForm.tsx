"use client";
import { useState } from "react";
import { rpc, newKey, ApiError } from "@/lib/api";
import { FieldInput, diffForm, saveWithChecks, toInput, useApp } from "./ui";

const WIDE = new Set(["issue", "fault", "resolution", "line_size_qty", "order_url", "notes", "description"]);

/** Generic edit form for any audited entity, driven by field_defs. */
export function RecordForm({ entity, record, kind, fields, onSaved, saveLabel = "Save changes", material }: {
  entity: string; record: Record<string, any>; kind?: string; fields?: string[];
  onSaved: () => void | Promise<void>; saveLabel?: string; material?: string | null;
}) {
  const app = useApp();
  const defs = app.refs.fieldDefs
    .filter((d) => d.entity === entity && d.editable && (!kind || !d.kinds || d.kinds.includes(kind)) && (!fields || fields.includes(d.field)))
    .sort((a, b) => (fields ? fields.indexOf(a.field) - fields.indexOf(b.field) : a.sort_order - b.sort_order));
  const init = () => Object.fromEntries(defs.map((d) => [d.field, toInput(d, record[d.field])]));
  const [form, setForm] = useState<Record<string, string | string[]>>(init);
  const [busy, setBusy] = useState(false);
  const mat = entity === "filing" ? (form.material_type as string) || material || null : (form.material_type as string) || null;

  const save = async () => {
    const diff = diffForm(defs, record, form);
    setBusy(true);
    try {
      await saveWithChecks(app, defs, diff, async (zeros) => {
        const r = await rpc("update_record", {
          p_entity: entity, p_id: record.id, p_expected_version: record.version,
          p_changes: diff.changes, p_clear: diff.clear, p_confirm_zero: zeros, p_reason: "Manual edit", p_idem: newKey(),
        });
        app.notify(r.changed ? `Saved (${Object.keys(r.changes || {}).length} field(s)) · version ${r.version}` : "No changes");
        await app.reload();
        await onSaved();
      });
    } catch (e) {
      const err = e as ApiError;
      app.notify(err.message, true);
      if (err.code === "STALE_VERSION") await app.reload();
    } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="fields">
        {defs.map((d) => (
          <div key={d.field} className={"field" + (WIDE.has(d.field) || d.ftype === "products" || d.ftype === "list_array" ? " wide" : "")}>
            <label htmlFor={`rf-${entity}-${d.field}`}>{d.label}</label>
            <FieldInput id={`rf-${entity}-${d.field}`} def={d} refs={app.refs} material={mat} value={form[d.field]}
              onChange={(v) => setForm((f) => ({ ...f, [d.field]: v }))} />
          </div>
        ))}
      </div>
      {app.canWrite && (
        <p className="tools" style={{ marginTop: 12 }}>
          <button className="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : saveLabel}</button>
          <button onClick={() => setForm(init())}>Reset</button>
          <small>Blank fields stay unknown. Removing a saved value asks for confirmation.</small>
        </p>
      )}
    </div>
  );
}
