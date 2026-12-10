// GENERATED from lib/gather.ts by scripts/sync-shared.mjs — do not edit
// Loads everything the consolidated workbook needs. Used by the app (manual export) and the backup function.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import type { BackupData } from "./workbook.ts";

async function all(sb: SupabaseClient, table: string, order: string): Promise<Record<string, any>[]> {
  const out: Record<string, any>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select("*").order(order).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function gatherBackupData(sb: SupabaseClient, label: string): Promise<BackupData> {
  const [fieldDefs, tickets, filings, notes, orderLines, shipments, resolutions, audit, snapshots, raw, conflicts, batches, backupRuns] = await Promise.all([
    all(sb, "field_defs", "sort_order"), all(sb, "ticket_overview", "record_key"), all(sb, "filing_queue", "id"),
    all(sb, "ticket_notes", "id"), all(sb, "order_lines", "id"), all(sb, "shipments", "id"), all(sb, "resolutions", "id"),
    all(sb, "audit_log", "id"), all(sb, "filing_snapshots", "filed_at"), all(sb, "raw_source_rows", "id"),
    all(sb, "field_conflicts", "id"), all(sb, "import_batches", "created_at"), all(sb, "backup_runs", "started_at"),
  ]);
  return {
    fieldDefs: fieldDefs as BackupData["fieldDefs"], tickets, filings, notes, orderLines, shipments, resolutions,
    audit, snapshots, raw, conflicts, batches, backupRuns, exportedAt: new Date().toISOString(), label,
  };
}
