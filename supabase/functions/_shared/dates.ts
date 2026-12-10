// GENERATED from lib/dates.ts by scripts/sync-shared.mjs — do not edit
// Business dates use America/Detroit (same rules as America/New_York).
export const TZ = "America/Detroit";

export function detroitParts(d: Date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short",
  });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    weekday: p.weekday as string,
  };
}

const VERSIONS: Record<string, string> = { Mon: "V1", Tue: "V2", Wed: "V3", Thu: "V4", Fri: "V5" };

/** Weekday backup label: Monday V1 … Friday V5. Null on weekends. */
export function backupVersion(weekday: string): string | null {
  return VERSIONS[weekday] ?? null;
}

export function backupFileName(d: Date = new Date(), prefix = "CSR_Desk_Backup"): string {
  const p = detroitParts(d);
  return `${prefix}_${p.date}_${backupVersion(p.weekday) ?? "MANUAL"}.xlsx`;
}

/** True when the scheduled backup should run now: weekday, 16:30–16:59 Detroit time, not a holiday. */
export function isBackupWindow(d: Date, holidays: string[] = []): boolean {
  const p = detroitParts(d);
  return !!backupVersion(p.weekday) && p.hour === 16 && p.minute >= 30 && !holidays.includes(p.date);
}

export function fmtDate(date: string | null | undefined, time?: string | null) {
  if (!date) return "—";
  return time ? `${date} ${time.slice(0, 5)}` : date;
}
