// GENERATED from lib/gather.ts by scripts/sync-shared.mjs — do not edit
// Loads everything the consolidated workbook needs in ONE database call, so every sheet
// comes from the same snapshot. Used by the app (manual export) and the backup function.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import type { BackupData } from "./workbook.ts";

export async function gatherBackupData(sb: SupabaseClient, label: string, asService = false): Promise<BackupData & { snapshotAt: string }> {
  const { data, error } = await sb.rpc(asService ? "backup_snapshot" : "backup_snapshot_for_user");
  if (error) throw new Error("snapshot: " + error.message);
  const d = data as Record<string, any>;
  return { ...(d as any), snapshotAt: d.snapshot_at, exportedAt: new Date().toISOString(), label };
}
