"use client";
import { useMemo } from "react";
import { useApp, money } from "../ui";

function Bars({ title, data }: { title: string; data: [string, number][] }) {
  const max = Math.max(1, ...data.map((d) => d[1]));
  return (
    <div className="panel">
      <h3 style={{ marginBottom: 10 }}>{title}</h3>
      <div className="bars">
        {data.map(([k, v]) => (
          <div key={k} className="bar"><span className="truncate" title={k}>{k}</span>
            <div><div className="fill" style={{ width: `${(v / max) * 100}%` }} /></div><b style={{ textAlign: "right" }}>{v}</b></div>
        ))}
        {!data.length && <p className="muted">No data yet.</p>}
      </div>
    </div>
  );
}

const count = (xs: (string | null | undefined)[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x || "Unknown", (m.get(x || "Unknown") || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

export function Analytics() {
  const app = useApp();
  const a = useMemo(() => {
    const t = app.tickets, f = app.filings;
    const byMonth = count(t.map((x) => x.opened_on?.slice(0, 7) || null)).sort((x, y) => x[0].localeCompare(y[0]));
    const sum = (xs: (number | string | null | undefined)[]) => xs.reduce<number>((s, v) => s + (v === null || v === undefined ? 0 : Number(v)), 0);
    const filedClaims = f.filter((x) => x.kind === "claim" && x.status === "FILED");
    const filedLimits = f.filter((x) => x.kind === "limits" && x.status === "FILED");
    return {
      byMonth, byMaterial: count(t.map((x) => x.material_type)), byStatus: count(t.map((x) => x.ticket_status)),
      byFault: count(f.filter((x) => x.kind === "limits").map((x) => x.raw?.fault)),
      byProblem: count(f.filter((x) => x.kind === "limits").map((x) => x.raw?.problem)),
      byIssue: count(f.filter((x) => x.kind === "claim").map((x) => x.raw?.claim_issue)),
      filingStatus: count(f.map((x) => `${x.kind === "claim" ? "Claims" : "LIMITS"} · ${x.status}`)),
      claimProduct: sum(filedClaims.map((x) => x.answers[5]?.value)),
      claimShip: sum(filedClaims.map((x) => x.answers[6]?.value)),
      limitsValue: sum(filedLimits.map((x) => x.answers[3]?.value)),
      productCost: sum(t.map((x) => x.affected_product_cost)),
      actualShip: sum(t.map((x) => x.actual_shipping_cost)),
      custShip: sum(t.map((x) => x.customer_shipping)),
    };
  }, [app.tickets, app.filings]);
  return (
    <>
      <div className="stats">
        <div className="stat"><span className="muted">Filed claims · product cost</span><strong>${money(a.claimProduct)}</strong></div>
        <div className="stat"><span className="muted">Filed claims · actual shipping</span><strong>${money(a.claimShip)}</strong></div>
        <div className="stat"><span className="muted">Filed LIMITS · value (Q4)</span><strong>${money(a.limitsValue)}</strong></div>
        <div className="stat"><span className="muted">Affected product cost (all)</span><strong>${money(a.productCost)}</strong></div>
        <div className="stat"><span className="muted">Actual FedEx shipping (all)</span><strong>${money(a.actualShip)}</strong></div>
        <div className="stat"><span className="muted">Customer shipping charged (all)</span><strong>${money(a.custShip)}</strong></div>
      </div>
      <p className="muted">Totals add only known amounts; unknown values are excluded, not counted as zero. Claim totals are informational, not approved payouts.</p>
      <div className="row2">
        <Bars title="Tickets opened by month" data={a.byMonth} />
        <Bars title="Tickets by material" data={a.byMaterial} />
        <Bars title="Filing status" data={a.filingStatus} />
        <Bars title="Ticket status" data={a.byStatus} />
        <Bars title="LIMITS fault (confirmed)" data={a.byFault} />
        <Bars title="LIMITS problem" data={a.byProblem} />
        <Bars title="Claim issue" data={a.byIssue} />
      </div>
    </>
  );
}
