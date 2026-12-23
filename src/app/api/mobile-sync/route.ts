import { NextRequest, NextResponse } from "next/server";
import { reconcileMobileSync, type SyncRecord } from "@/lib/mobileAppSync";
import {
  applyIsolatedWrites,
  parseIsolationLevel,
  type IsolationWrite,
} from "@/lib/appIsolation";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    clientRecords?: SyncRecord[];
    serverRecords?: SyncRecord[];
    offlineQueue?: SyncRecord[];
    isolationLevel?: unknown;
  };

  const level = parseIsolationLevel(body.isolationLevel);
  const serverRecords = body.serverRecords ?? [];
  const clientRecords = body.clientRecords ?? [];
  const offlineQueue = body.offlineQueue ?? [];

  const result = reconcileMobileSync(clientRecords, serverRecords, offlineQueue);

  const writes: IsolationWrite[] = [...clientRecords, ...offlineQueue].map((record) => ({
    id: record.id,
    expectedVersion: record.version,
    payload: record.payload,
    updatedAtIso: record.updatedAtIso,
  }));

  const isolation = await applyIsolatedWrites(level, serverRecords, writes);

  return NextResponse.json({ ...result, isolation }, { status: 200 });
}
