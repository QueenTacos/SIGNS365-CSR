"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { loadFilings, loadRefs, loadTickets, rpc, loadTable } from "@/lib/api";
import { backupVersion, detroitParts } from "@/lib/dates";
import type { FilingRow, Refs, Ticket } from "@/lib/types";
import { AppCtx, ConfirmModal, type ConfirmOpts, type Ctx, type Page } from "./ui";
import { TicketDrawer } from "./TicketDrawer";
import { Dashboard } from "./pages/Dashboard";
import { MasterData } from "./pages/MasterData";
import { AddTicket } from "./pages/AddTicket";
import { Queue } from "./pages/Queue";
import { TicketList } from "./pages/TicketList";
import { MissingData } from "./pages/MissingData";
import { DataReview } from "./pages/DataReview";
import { ImportExport } from "./pages/ImportExport";
import { Analytics } from "./pages/Analytics";
import { Settings } from "./pages/Settings";
import { AiActivity } from "./pages/AiActivity";

const PAGES: Page[] = ["Dashboard", "Master Data", "Add Ticket", "LIMITS", "Claims", "Filed", "Closed Tickets",
  "Missing Data", "Data Review", "AI Activity", "Import / Export", "Analytics", "Settings"];
const slug = (p: string) => p.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "");

function Login() {
  const [email, setEmail] = useState(""), [pw, setPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <h1>CSR Desk</h1>
      <small>Private workspace · authorized accounts only</small>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr("");
        const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password: pw });
        setBusy(false);
        if (error) setErr(error.message === "Invalid login credentials" ? "Email or password is incorrect." : error.message);
      }}>
        <div className="field"><label htmlFor="em">Email</label><input id="em" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
        <div className="field"><label htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></div>
        {err && <div className="notice bad">{err}</div>}
        <button className="primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <p className="muted" style={{ fontSize: 12, marginTop: 16 }}>There is no public sign-up. Ask the owner to add your account.</p>
    </div>
  );
}

export default function Root() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<string | null | undefined>(undefined);
  const [refs, setRefs] = useState<Refs | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [filings, setFilings] = useState<FilingRow[]>([]);
  const [loadErr, setLoadErr] = useState("");
  const [page, setPage] = useState<Page>("Dashboard");
  const [drawer, setDrawer] = useState<{ id: string; tab: string; filingId?: string } | null>(null);
  const [toast, setToast] = useState<{ m: string; bad?: boolean } | null>(null);
  const [confirmState, setConfirmState] = useState<{ opts: ConfirmOpts; resolve: (v: boolean) => void } | null>(null);
  const [backupAlert, setBackupAlert] = useState("");
  const [env, setEnv] = useState<string>("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let sub: { unsubscribe: () => void } | undefined;
    try {
      supabase().auth.getSession().then(({ data }) => setSession(data.session));
      sub = supabase().auth.onAuthStateChange((_e, s) => setSession(s)).data.subscription;
    } catch (e) { setLoadErr((e as Error).message); setSession(null); }
    return () => sub?.unsubscribe();
  }, []);

  // hash routing (#/claims)
  useEffect(() => {
    const fromHash = () => {
      const h = location.hash.replace(/^#\/?/, "");
      const p = PAGES.find((x) => slug(x) === h);
      if (p) setPage(p);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  const notify = useCallback((m: string, bad?: boolean) => {
    setToast({ m, bad });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), bad ? 7000 : 3500);
  }, []);

  const reload = useCallback(async () => {
    try {
      const [t, f] = await Promise.all([loadTickets(), loadFilings()]);
      setTickets(t); setFilings(f);
    } catch (e) { notify((e as Error).message, true); }
  }, [notify]);

  useEffect(() => {
    if (!session) { setRole(undefined); return; }
    (async () => {
      try {
        const r = await rpc<string | null>("my_role", {});
        setRole(r);
        if (!r) return;
        const [rf] = await Promise.all([loadRefs(), reload()]);
        setEnv((await rpc<string | null>("app_environment", {})) || "unconfigured");
        setRefs(rf);
        // Surface a missed or failed scheduled backup.
        const runs = await loadTable<any>("backup_runs", "started_at", false, 20);
        const last = runs.find((b) => b.kind === "scheduled" && b.status !== "skipped");
        const p = detroitParts();
        const holidays = (rf.settings.backup_holidays as string[]) || [];
        const dueToday = backupVersion(p.weekday) && !holidays.includes(p.date) && (p.hour > 17 || (p.hour === 17 && p.minute >= 0)) && rf.settings.backup_enabled !== false;
        if (last && last.status === "failed") setBackupAlert(`The last scheduled backup (${last.run_date}) FAILED: ${last.error || "unknown error"}`);
        else if (dueToday && !runs.some((b) => b.kind === "scheduled" && b.run_date === p.date && b.status === "succeeded"))
          setBackupAlert(`Today's 4:30 PM backup (${p.date}) has not been recorded.`);
      } catch (e) { setLoadErr((e as Error).message); }
    })();
  }, [session, reload]);

  const go = useCallback((p: Page) => { setPage(p); history.replaceState(null, "", "#/" + slug(p)); }, []);
  const confirm = useCallback((opts: ConfirmOpts) => new Promise<boolean>((resolve) => setConfirmState({ opts, resolve })), []);
  const open = useCallback((id: string, tab = "details", filingId?: string) => setDrawer({ id, tab, filingId }), []);

  const ctx: Ctx | null = useMemo(() => refs && role ? {
    refs, tickets, filings, role: role as Ctx["role"], email: session?.user.email || "",
    canWrite: role === "owner" || role === "editor", env, reload, notify, confirm, open, go,
  } : null, [refs, tickets, filings, role, session, reload, notify, confirm, open, go]);

  if (loadErr && !session) return <div className="login"><h1>CSR Desk</h1><div className="notice bad">{loadErr}</div></div>;
  if (session === undefined) return <div className="login">Loading…</div>;
  if (!session) return <Login />;
  if (role === null) return (
    <div className="login"><h1>No access</h1><p>{session.user.email} is signed in but is not on the CSR Desk allowlist.</p>
      <button onClick={() => supabase().auth.signOut()}>Sign out</button></div>
  );
  if (!ctx) return <div className="login">{loadErr ? <div className="notice bad">{loadErr}</div> : "Loading your records…"}</div>;

  const counts = {
    LIMITS: filings.filter((f) => f.kind === "limits" && !["FILED", "NOT APPLICABLE"].includes(f.status)).length,
    Claims: filings.filter((f) => f.kind === "claim" && !["FILED", "NOT APPLICABLE"].includes(f.status)).length,
  } as Record<string, number>;

  const subtitle: Partial<Record<Page, string>> = {
    Dashboard: "One source of truth. Two independent filing queues.",
    LIMITS: "Read the prepared answers, copy values, and complete the official work form.",
    Claims: "Read the prepared answers, copy values, and complete the official work form.",
    "Master Data": "Spreadsheet view of every record. Click a cell to edit; every change is audited.",
  };

  return (
    <AppCtx.Provider value={ctx}>
      <div className="app">
        <aside className="nav">
          <div className="brand">CSR Desk<small>Signs365 · cloud workspace</small></div>
          {PAGES.filter((p) => ctx.canWrite || p !== "Add Ticket").map((p) => (
            <button key={p} className={page === p ? "active" : ""} onClick={() => go(p)}>
              {p}{counts[p] !== undefined ? ` · ${counts[p]}` : ""}
            </button>
          ))}
          <footer>
            {ctx.email}<br />Role: {ctx.role}<br />
            <button onClick={() => reload().then(() => notify("Refreshed"))}>↻ Refresh data</button><br />
            <button onClick={() => supabase().auth.signOut()}>Sign out</button>
          </footer>
        </aside>
        <main className="main">
          <div className="top">
            <div><h1>{page}</h1><div className="muted">{subtitle[page] || "Search, review and update records."}</div></div>
            <div className="tools">
              {ctx.canWrite && <button onClick={() => go("Add Ticket")}>+ Add ticket</button>}
              <button className="primary" onClick={() => go("Import / Export")}>Export / backups</button>
            </div>
          </div>
          {backupAlert && <div className="notice bad">{backupAlert} <button className="small" onClick={() => go("Import / Export")}>Open backups</button></div>}
          {env === "development" && <div className="notice warn"><b>DEVELOPMENT</b> — fictional data only. Never enter or paste real customer information here.</div>}
          {env === "unconfigured" && <div className="notice bad"><b>Environment not configured</b> — imports are locked until the project is configured.</div>}
          {ctx.role === "viewer" && <div className="notice">Read-only access.</div>}
          {page === "Dashboard" && <Dashboard />}
          {page === "Master Data" && <MasterData />}
          {page === "Add Ticket" && <AddTicket />}
          {page === "LIMITS" && <Queue kind="limits" />}
          {page === "Claims" && <Queue kind="claim" />}
          {page === "Filed" && <Queue kind="filed" />}
          {page === "Closed Tickets" && <TicketList mode="closed" />}
          {page === "Missing Data" && <MissingData />}
          {page === "Data Review" && <DataReview />}
          {page === "AI Activity" && <AiActivity />}
          {page === "Import / Export" && <ImportExport />}
          {page === "Analytics" && <Analytics />}
          {page === "Settings" && <Settings />}
        </main>
      </div>
      {drawer && <TicketDrawer key={drawer.id + drawer.tab + (drawer.filingId || "")} ticketUuid={drawer.id} initialTab={drawer.tab} initialFiling={drawer.filingId} onClose={() => setDrawer(null)} />}
      {confirmState && <ConfirmModal opts={confirmState.opts} done={(v) => { confirmState.resolve(v); setConfirmState(null); }} />}
      {toast && <div className={"toast" + (toast.bad ? " bad" : "")} role="status">{toast.m}</div>}
    </AppCtx.Provider>
  );
}
