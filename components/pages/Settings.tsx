"use client";
import { useEffect, useState } from "react";
import { loadAll, rpc } from "@/lib/api";
import { Modal, copyText, useApp } from "../ui";

export function Settings() {
  const app = useApp();
  const owner = app.role === "owner";
  const s = app.refs.settings;
  const [claimsUrl, setClaimsUrl] = useState((s.claims_form_url as string) || "");
  const [limitsUrl, setLimitsUrl] = useState((s.limits_form_url as string) || "");
  const [holidays, setHolidays] = useState(((s.backup_holidays as string[]) || []).join("\n"));
  const [users, setUsers] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [newKeyInfo, setNewKeyInfo] = useState<any>(null);
  const [newUser, setNewUser] = useState({ email: "", role: "editor" });

  const load = async () => {
    try {
      setUsers(await loadAll("app_users", "*", "email"));
      if (owner) setClients(await rpc("list_ai_clients", {}));
    } catch (e) { app.notify((e as Error).message, true); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const set = async (key: string, value: unknown, msg = "Saved") => {
    try { await rpc("set_setting", { p_key: key, p_value: value }); app.notify(msg); await app.reload(); location.reload(); }
    catch (e) { app.notify((e as Error).message, true); }
  };

  const createClient = async (name: string, scopes: string[]) => {
    if (!(await app.confirm({ title: `Create AI access key for ${name}?`, body: <p>Permissions: {scopes.join(", ")}. The key is shown once. Connect an assistant only after you have permission to do so.</p> }))) return;
    try { setNewKeyInfo(await rpc("create_ai_client", { p_name: name, p_scopes: scopes })); await load(); }
    catch (e) { app.notify((e as Error).message, true); }
  };

  return (
    <>
      <div className="panel">
        <h2>Official form links</h2>
        <p className="muted">Opened from the filing view. Nothing is ever submitted automatically.</p>
        <div className="field"><label>FedEx Claims Microsoft Form</label><input value={claimsUrl} disabled={!owner} onChange={(e) => setClaimsUrl(e.target.value)} /></div>
        {owner && <p><button onClick={() => set("claims_form_url", claimsUrl.trim() || null)}>Save Claims link</button></p>}
        <div className="field"><label>LIMITS Microsoft Form</label><input value={limitsUrl} disabled={!owner} placeholder="Paste the official LIMITS form link" onChange={(e) => setLimitsUrl(e.target.value)} /></div>
        {owner && <p><button onClick={() => set("limits_form_url", limitsUrl.trim() || null)}>Save LIMITS link</button></p>}
      </div>

      <div className="panel">
        <h2>Daily backups</h2>
        <p>Automatic Excel backup every workday at 4:30 PM Eastern (Monday V1 … Friday V5), stored privately. Status: <b>{s.backup_enabled === false ? "OFF" : "ON"}</b>.</p>
        {owner && <p><button onClick={() => set("backup_enabled", s.backup_enabled === false)}>{s.backup_enabled === false ? "Turn on" : "Turn off"} scheduled backups</button></p>}
        <div className="field"><label>Approved holidays to skip (one YYYY-MM-DD per line)</label>
          <textarea value={holidays} disabled={!owner} onChange={(e) => setHolidays(e.target.value)} /></div>
        {owner && <p><button onClick={() => set("backup_holidays", holidays.split(/\s+/).map((x) => x.trim()).filter(Boolean))}>Save holidays</button></p>}
      </div>

      <div className="panel">
        <h2>Historical data import</h2>
        <p>Real customer data import is <b>{s.import_authorized === true ? "UNLOCKED" : "LOCKED"}</b>. {s.import_authorized === true ? "" : "In the development project it can never be unlocked; only fictional records are accepted there."}</p>
        {owner && (s.import_authorized === true
          ? <button onClick={() => set("import_authorized", false)}>Lock real-data import</button>
          : <button onClick={async () => {
              if (await app.confirm({ title: "Record company authorization", body: <p>Unlock importing real customer records into this project. Only continue if your company has approved storing customer data in this application and hosting.</p>, requireCheck: "Company authorization has been obtained for importing real customer data.", ok: "Unlock import" }))
                set("import_authorized", true, "Import unlocked");
            }}>Record authorization…</button>)}
      </div>

      <div className="panel">
        <h2>Users</h2>
        <p className="muted">No public sign-up. Create the login in Supabase (Authentication → Users → Invite), then add it here.</p>
        <div className="tablewrap"><table>
          <thead><tr><th>Email</th><th>Role</th><th>Active</th>{owner && <th />}</tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.user_id}><td>{u.email}</td><td>{u.role}</td><td>{u.active ? "Yes" : "No"}</td>
              {owner && <td className="tools">
                <select value={u.role} style={{ width: "auto" }} onChange={async (e) => { try { await rpc("set_user_access", { p_user: u.user_id, p_role: e.target.value, p_active: u.active }); load(); } catch (er) { app.notify((er as Error).message, true); } }}>
                  <option>owner</option><option>editor</option><option>viewer</option></select>
                <button className="small" onClick={async () => { try { await rpc("set_user_access", { p_user: u.user_id, p_role: u.role, p_active: !u.active }); load(); } catch (er) { app.notify((er as Error).message, true); } }}>{u.active ? "Deactivate" : "Activate"}</button>
              </td>}</tr>))}
          </tbody></table></div>
        {owner && (
          <div className="tools" style={{ marginTop: 10 }}>
            <input style={{ maxWidth: 280 }} placeholder="email of existing Supabase user" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} />
            <select style={{ width: "auto" }} value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}><option>editor</option><option>viewer</option><option>owner</option></select>
            <button onClick={async () => { try { await rpc("add_allowed_user", { p_email: newUser.email, p_role: newUser.role }); setNewUser({ email: "", role: "editor" }); load(); app.notify("User added"); } catch (e) { app.notify((e as Error).message, true); } }}>Add to allowlist</button>
          </div>
        )}
      </div>

      {owner && (
        <div className="panel">
          <h2>AI access (ChatGPT / Claude)</h2>
          <p className="muted">Each assistant gets its own key with limited permissions: <code>read</code>, <code>tickets:write</code> (preview → you approve → commit), <code>filings:write</code> (form answers). No key can mark anything filed or run SQL.</p>
          <div className="tablewrap"><table>
            <thead><tr><th>Name</th><th>Permissions</th><th>Active</th><th>Last used</th><th /></tr></thead>
            <tbody>{clients.map((c) => (
              <tr key={c.id}><td>{c.name}</td><td>{c.scopes.join(", ")}</td><td>{c.active ? "Yes" : "No"}</td><td>{c.last_used_at ? new Date(c.last_used_at).toLocaleString() : "never"}</td>
                <td><button className="small" onClick={async () => { try { await rpc("set_ai_client", { p_id: c.id, p_active: !c.active, p_scopes: null }); load(); } catch (e) { app.notify((e as Error).message, true); } }}>{c.active ? "Revoke" : "Re-enable"}</button></td></tr>))}
            </tbody></table></div>
          <div className="tools" style={{ marginTop: 10 }}>
            <button onClick={() => createClient("ChatGPT", ["read"])}>New ChatGPT key (read-only)</button>
            <button onClick={() => createClient("Claude", ["read"])}>New Claude key (read-only)</button>
            <button onClick={() => { const n = prompt("Name for this key (e.g. Claude write):"); if (n) createClient(n, ["read", "tickets:write"]); }}>New key with ticket updates…</button>
          </div>
          <p className="muted">Recommended: start read-only, test, then add write permission. Connection instructions: docs/AI_INTEGRATION.md in the repository.</p>
        </div>
      )}

      <div className="panel">
        <h2>Material & product parameters (official)</h2>
        <p className="muted">These match the official forms exactly and are enforced on every save.</p>
        <div className="tablewrap" style={{ maxHeight: 360 }}><table>
          <thead><tr><th>MATERIAL</th><th>Form label</th><th>Products</th></tr></thead>
          <tbody>{app.refs.materials.map((m) => <tr key={m.code}><td>{m.code}</td><td>{m.form_label}</td><td style={{ whiteSpace: "normal" }}>{(app.refs.catalog[m.code] || []).join(" · ")}</td></tr>)}</tbody>
        </table></div>
        <div className="tablewrap" style={{ maxHeight: 360, marginTop: 10 }}><table>
          <thead><tr><th>List</th><th>Options</th></tr></thead>
          <tbody>{Object.entries(app.refs.options).map(([k, v]) => <tr key={k}><td>{k}</td><td style={{ whiteSpace: "normal" }}>{v.join(" · ")}</td></tr>)}</tbody>
        </table></div>
      </div>

      {newKeyInfo && (
        <Modal title="Copy this key now" onClose={() => setNewKeyInfo(null)}>
          <p>Key for <b>{newKeyInfo.name}</b> ({newKeyInfo.scopes.join(", ")}). It is not stored and cannot be shown again.</p>
          <div className="history" style={{ fontFamily: "monospace" }}>{newKeyInfo.api_key}</div>
          <button className="primary" onClick={() => copyText(newKeyInfo.api_key, app.notify)}>Copy key</button>
        </Modal>
      )}
    </>
  );
}
