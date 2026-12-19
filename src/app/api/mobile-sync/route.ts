import { NextRequest, NextResponse } from "next/server";
import { reconcileMobileSync, type SyncRecord } from "@/lib/mobileAppSync";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    clientRecords?: SyncRecord[];
    serverRecords?: SyncRecord[];
    offlineQueue?: SyncRecord[];
  };

  const result = reconcileMobileSync(
    body.clientRecords ?? [],
    body.serverRecords ?? [],
    body.offlineQueue ?? [],
  );
  return NextResponse.json(result, { status: 200 });
}
