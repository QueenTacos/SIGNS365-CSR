export type Answer = {
  n: number; label: string; entity: "ticket" | "filing"; field: string;
  value: string | null; from: "ticket" | "filing" | null; options?: string;
};

export type Ticket = {
  id: string; ticket_id: string | null; record_key: string; order_number: string | null;
  customer_contact: string | null; opened_on: string | null; opened_time: string | null; opened_tz: string;
  ticket_status: string | null; closed_on: string | null; material_type: string | null; material: string | null;
  line_size_qty: string | null; issue: string | null; fault: string | null; resolution: string | null;
  reprint_order: string | null; delivery: string | null;
  order_subtotal: number | null; customer_shipping: number | null; order_total: number | null; shipping_waiver: number | null;
  limits_value: number | null; affected_product_cost: number | null; actual_shipping_cost: number | null;
  original_tracking: string | null; shipping_methods: string[] | null; order_url: string | null;
  point_of_contact: string | null; claim_number: string | null; last_action: string | null;
  legacy_status: string | null; source: string | null; extra: Record<string, unknown>;
  version: number; created_at: string; updated_at: string;
  limits_status: string | null; claim_status: string | null; note_count: number; open_conflicts: number;
  [k: string]: unknown;
};

export type FilingRow = {
  id: string; ticket_uuid: string; kind: "claim" | "limits"; seq: number; review_state: string;
  legacy_status: string | null; claim_eligibility: string | null; version: number;
  filed_at: string | null; filed_by_label: string | null; updated_at: string;
  record_key: string; ticket_id: string | null; order_number: string | null; customer_contact: string | null;
  opened_on: string | null; opened_time: string | null; material: string | null; ticket_material_type: string | null;
  issue: string | null; ticket_status: string | null; internal_fault: string | null; internal_resolution: string | null;
  limits_value: number | null; ticket_version: number; sort_value: number | null;
  answers: Answer[]; status: FilingStatus; answered: number; raw: Record<string, any>;
};

export type FilingStatus = "NEEDS REVIEW" | "INCOMPLETE" | "READY TO FILE" | "FILED" | "NOT APPLICABLE";

export type FieldDef = {
  entity: string; field: string; label: string; ftype: string; list_name: string | null;
  kinds: string[] | null; sort_order: number; editable: boolean;
};

export type Refs = {
  fieldDefs: FieldDef[];
  options: Record<string, string[]>;
  materials: { code: string; form_label: string }[];
  catalog: Record<string, string[]>;
  settings: Record<string, unknown>;
};
