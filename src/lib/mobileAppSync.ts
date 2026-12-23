import { normalizeAppRecords } from "@/lib/appNormalization";

export interface SyncRecord {
  id: string;
  version: number;
  updatedAtIso: string;
  payload: Record<string, unknown>;
}

export interface SyncBatchResult {
  merged: SyncRecord[];
  conflictsResolved: Array<{ id: string; winner: "client" | "server" }>;
  queuedOfflineCount: number;
}

export function reconcileMobileSync(
  clientRecords: SyncRecord[],
  serverRecords: SyncRecord[],
  offlineQueue: SyncRecord[] = [],
): SyncBatchResult {
  const byId = new Map<string, SyncRecord>();
  const conflictsResolved: Array<{ id: string; winner: "client" | "server" }> = [];

  for (const s of normalizeAppRecords(serverRecords)) {
    byId.set(s.id, s);
  }

  for (const c of normalizeAppRecords([...clientRecords, ...offlineQueue])) {
    const existing = byId.get(c.id);
    if (!existing) {
      byId.set(c.id, c);
      continue;
    }
    const clientWins =
      c.version > existing.version ||
      (c.version === existing.version && c.updatedAtIso >= existing.updatedAtIso);
    if (clientWins) {
      byId.set(c.id, c);
      conflictsResolved.push({ id: c.id, winner: "client" });
    } else {
      conflictsResolved.push({ id: c.id, winner: "server" });
    }
  }

  return {
    merged: Array.from(byId.values()),
    conflictsResolved,
    queuedOfflineCount: offlineQueue.length,
  };
}
