export type WillAuditAction =
  | "will_created"
  | "beneficiary_updated"
  | "checkin_recorded"
  | "claim_executed";

export interface WillAuditLogEntry {
  id: string;
  willId: string;
  actor: string;
  action: WillAuditAction;
  timestamp: string;
  summary: string;
}

export interface AuditLogFilter {
  willId?: string;
  action?: WillAuditAction;
  actor?: string;
  fromIso?: string;
  toIso?: string;
}

export function filterAuditLogs(
  entries: WillAuditLogEntry[],
  filter: AuditLogFilter,
): WillAuditLogEntry[] {
  return entries
    .filter((entry) => {
      if (filter.willId && entry.willId !== filter.willId) return false;
      if (filter.action && entry.action !== filter.action) return false;
      if (filter.actor && !entry.actor.toLowerCase().includes(filter.actor.toLowerCase())) {
        return false;
      }
      if (filter.fromIso && entry.timestamp < filter.fromIso) return false;
      if (filter.toIso && entry.timestamp > filter.toIso) return false;
      return true;
    })
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function exportAuditLogs(
  entries: WillAuditLogEntry[],
  format: "json" | "csv",
): string {
  if (format === "csv") {
    const header = "id,willId,actor,action,timestamp,summary";
    const rows = entries.map(
      (e) => `${e.id},${e.willId},${e.actor},${e.action},${e.timestamp},"${e.summary.replace(/"/g, '""')}"`,
    );
    return [header, ...rows].join("\n");
  }
  return JSON.stringify(entries, null, 2);
}
