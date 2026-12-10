// Assisted entry: pulls candidate values out of pasted text (email, order page, notes).
// Everything returned is a SUGGESTION shown for review; nothing is saved without the user's confirmation.

export type Suggestion = { field: string; value: string; evidence: string };

const grab = (text: string, rx: RegExp) => {
  const m = rx.exec(text);
  return m ? { value: m[1].trim(), evidence: m[0].trim().slice(0, 120) } : null;
};

export function extractFromText(text: string): Suggestion[] {
  const out: Suggestion[] = [];
  const push = (field: string, r: { value: string; evidence: string } | null, fix?: (v: string) => string | null) => {
    if (!r) return;
    const v = fix ? fix(r.value) : r.value;
    if (v) out.push({ field, value: v, evidence: r.evidence });
  };
  const money = (v: string) => {
    const n = v.replace(/[$,\s]/g, "");
    return /^\d+(\.\d{1,2})?$/.test(n) ? n : null;
  };
  push("ticket_id", grab(text, /\b(?:ticket|case)\s*(?:#|no\.?|number|id)?\s*[:\-]?\s*(\d{4,})\b/i));
  push("order_number", grab(text, /\border\s*(?:#|no\.?|number)?\s*[:\-]?\s*(\d{4,})\b/i));
  push("original_tracking", grab(text, /\btracking\s*(?:#|no\.?|number)?\s*[:\-]?\s*([A-Z0-9]{10,34})\b/i));
  push("customer_contact", grab(text, /\b(?:customer|contact|name)\s*[:\-]\s*([^\n\r]{2,80})/i));
  push("actual_shipping_cost", grab(text, /\b(?:actual|fedex|carrier)\s+shipping(?:\s+cost)?\s*[:\-]?\s*(\$?\s*[\d,]+(?:\.\d{1,2})?)/i), money);
  push("customer_shipping", grab(text, /\bcustomer\s+shipping(?:\s+charge)?\s*[:\-]?\s*(\$?\s*[\d,]+(?:\.\d{1,2})?)/i), money);
  push("order_total", grab(text, /\border\s+total\s*[:\-]?\s*(\$?\s*[\d,]+(?:\.\d{1,2})?)/i), money);
  push("opened_on", grab(text, /\b(?:opened|date)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2})\b/i));
  push("issue", grab(text, /\b(?:issue|problem)\s*[:\-]\s*([^\n\r]{3,200})/i));
  const methods: string[] = [];
  if (/\bfreight\b/i.test(text)) methods.push("FREIGHT");
  if (/\bovernight\b/i.test(text)) methods.push("OVERNIGHT");
  if (methods.length) out.push({ field: "shipping_methods", value: methods.join("; "), evidence: "mentions " + methods.join(" and ").toLowerCase() });
  return out;
}
