// Shared search / sort rules. Default: oldest opening date first, unknown dates last.
export type SortKey = "oldest" | "newest" | "ticket" | "value";

type Row = { opened_on?: string | null; opened_time?: string | null; record_key?: string; [k: string]: unknown };

const openedKey = (r: Row) => (r.opened_on ? r.opened_on + " " + (r.opened_time || "") : "");

export function sortRows<T extends Row>(rows: T[], sort: SortKey, value: (r: T) => number | null = () => null): T[] {
  return [...rows].sort((a, b) => {
    if (sort === "ticket") return String(a.record_key).localeCompare(String(b.record_key), undefined, { numeric: true });
    if (sort === "value") return (value(b) ?? -1) - (value(a) ?? -1);
    const aa = openedKey(a), bb = openedKey(b);
    if (!aa || !bb) return aa ? -1 : bb ? 1 : String(a.record_key).localeCompare(String(b.record_key), undefined, { numeric: true });
    return sort === "newest" ? bb.localeCompare(aa) : aa.localeCompare(bb);
  });
}

export function matches(r: Record<string, unknown>, q: string, keys: string[]) {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return keys.some((k) => String(r[k] ?? "").toLowerCase().includes(s));
}

export const SEARCH_KEYS = ["record_key", "ticket_id", "order_number", "customer_contact", "material", "material_type", "ticket_material_type", "issue", "original_tracking"];
