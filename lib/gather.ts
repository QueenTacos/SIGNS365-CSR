// Loads everything the consolidated workbook needs in ONE database call, so every sheet
// comes from the same snapshot. Used by the app (manual export) and the backup function.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BackupData } from "./workbook";

export async function gatherBackupData(sb: SupabaseClient, label: string, asService = false): Promise<BackupData & { snapshotAt: string }> {
  const { data, error } = await sb.rpc(asService ? "backup_snapshot" : "backup_snapshot_for_user");
  if (error) throw new Error("snapshot: " + error.message);
  const d = data as Record<string, any>;
  return { ...(d as any), snapshotAt: d.snapshot_at, exportedAt: new Date().toISOString(), label };
}
