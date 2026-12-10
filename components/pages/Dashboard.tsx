"use client";
import { useApp, type Page } from "../ui";

export function Dashboard() {
  const app = useApp();
  const f = app.filings;
  const open = (k: string) => f.filter((x) => x.kind === k && !["FILED", "NOT APPLICABLE"].includes(x.status));
  const stats: [string, number, Page][] = [
    ["Master records", app.tickets.length, "Master Data"],
    ["Closed tickets", app.tickets.filter((t) => String(t.ticket_status).toLowerCase() === "closed").length, "Closed Tickets"],
    ["LIMITS queue", open("limits").length, "LIMITS"],
    ["Claims queue", open("claim").length, "Claims"],
    ["Filed LIMITS", f.filter((x) => x.kind === "limits" && x.status === "FILED").length, "Filed"],
    ["Filed claims", f.filter((x) => x.kind === "claim" && x.status === "FILED").length, "Filed"],
    ["LIMITS ready", f.filter((x) => x.kind === "limits" && x.status === "READY TO FILE").length, "LIMITS"],
    ["Claims ready", f.filter((x) => x.kind === "claim" && x.status === "READY TO FILE").length, "Claims"],
  ];
  const missingCore = app.tickets.filter((t) => !t.material_type || !t.opened_on).length;
  const conflicts = app.tickets.reduce((a, t) => a + (t.open_conflicts || 0), 0);
  return (
    <>
      <div className="stats">
        {stats.map(([l, n, p]) => (
          <div key={l} className="stat click" onClick={() => app.go(p)}><span className="muted">{l}</span><strong>{n}</strong></div>
        ))}
      </div>
      <div className="panel">
        <h2>Start filing</h2>
        <p>Open a queue to see answers in the exact order of your work form. Missing fields are editable inline, and a filing is recorded only after you confirm the official submission.</p>
        <div className="tools">
          <button className="primary" onClick={() => app.go("Claims")}>Open claims queue</button>
          <button onClick={() => app.go("LIMITS")}>Open LIMITS queue</button>
          <button onClick={() => app.go("Missing Data")}>Review missing data</button>
        </div>
      </div>
      <div className="panel">
        <h2>Data health</h2>
        <p>{missingCore} record(s) missing material type or opening date · {conflicts} open data conflict(s) from historical sources.</p>
        <small>A saved edit is not a submission to Microsoft Forms. Ticket closure never marks LIMITS or Claims as filed.</small>
      </div>
    </>
  );
}
