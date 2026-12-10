import { supabase } from "./supabase";
import type { FilingRow, Refs, Ticket, FieldDef } from "./types";

export class ApiError extends Error {
  code: string;
  constructor(message: string) {
    const m = /^([A-Z_]+):\s*(.*)$/s.exec(message);
    super(m ? m[2] : message);
    this.code = m ? m[1] : "ERROR";
  }
}

export const newKey = () => crypto.randomUUID();

export async function rpc<T = any>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw new ApiError(error.message);
  return data as T;
}

async function all<T>(table: string, select = "*", order?: string): Promise<T[]> {
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    let q = supabase().from(table).select(select).range(from, from + page - 1);
    if (order) q = q.order(order);
    const { data, error } = await q;
    if (error) throw new ApiError(error.message);
    out.push(...((data as T[]) || []));
    if (!data || data.length < page) break;
  }
  return out;
}

export async function loadRefs(): Promise<Refs> {
  const [fieldDefs, opts, materials, cat, settings] = await Promise.all([
    all<FieldDef>("field_defs", "*", "sort_order"),
    all<{ list_name: string; value: string; sort_order: number }>("option_lists", "*", "sort_order"),
    all<{ code: string; form_label: string; sort_order: number }>("material_types", "*", "sort_order"),
    all<{ material_type: string; product: string; sort_order: number }>("product_catalog", "*", "sort_order"),
    all<{ key: string; value: unknown }>("app_settings"),
  ]);
  const options: Record<string, string[]> = {};
  for (const o of opts) (options[o.list_name] ||= []).push(o.value);
  const catalog: Record<string, string[]> = {};
  for (const c of cat) (catalog[c.material_type] ||= []).push(c.product);
  return {
    fieldDefs, options, materials, catalog,
    settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
  };
}

export const loadTickets = () => all<Ticket>("ticket_overview", "*", "record_key");
export const loadFilings = () => all<FilingRow>("filing_queue", "*", "id");

export async function loadTicketDetail(ticketUuid: string, recordKey: string, ticketId: string | null, orderNumber: string | null) {
  const s = supabase();
  const q = <T,>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>) =>
    p.then((r) => { if (r.error) throw new ApiError(r.error.message); return r.data as T; });
  const [notes, audit, snapshots, resolutions, lines, shipments, affected, conflicts, raw] = await Promise.all([
    q<any[]>(s.from("ticket_notes").select("*").eq("ticket_uuid", ticketUuid).order("id")),
    q<any[]>(s.from("audit_log").select("*").eq("record_key", recordKey).order("id", { ascending: false }).limit(500)),
    q<any[]>(s.from("filing_snapshots").select("*").eq("ticket_uuid", ticketUuid).order("filed_at")),
    q<any[]>(s.from("resolutions").select("*").eq("ticket_uuid", ticketUuid).order("created_at")),
    orderNumber ? q<any[]>(s.from("order_lines").select("*").eq("order_number", orderNumber).order("line_number")) : Promise.resolve([]),
    orderNumber ? q<any[]>(s.from("shipments").select("*").eq("order_number", orderNumber).order("created_at")) : Promise.resolve([]),
    q<any[]>(s.from("affected_lines").select("*").eq("ticket_uuid", ticketUuid)),
    ticketId ? q<any[]>(s.from("field_conflicts").select("*").eq("ticket_id", ticketId).order("id")) : Promise.resolve([]),
    ticketId
      ? q<any[]>(s.from("raw_source_rows").select("*").eq("ticket_id", ticketId).order("id").limit(200))
      : orderNumber ? q<any[]>(s.from("raw_source_rows").select("*").is("ticket_id", null).eq("order_number", orderNumber).order("id").limit(200)) : Promise.resolve([]),
  ]);
  return { notes, audit, snapshots, resolutions, lines, shipments, affected, conflicts, raw };
}

export async function loadTable<T = any>(table: string, order = "id", ascending = false, limit = 1000): Promise<T[]> {
  const { data, error } = await supabase().from(table).select("*").order(order, { ascending }).limit(limit);
  if (error) throw new ApiError(error.message);
  return (data as T[]) || [];
}

export { all as loadAll };
