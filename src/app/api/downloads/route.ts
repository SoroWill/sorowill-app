import { NextRequest, NextResponse } from "next/server";

export type DownloadStatus =
  | "queued"
  | "downloading"
  | "paused"
  | "completed"
  | "failed";

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  status: DownloadStatus;
  totalBytes: number;
  downloadedBytes: number;
  progress: number;
  resumable: boolean;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

interface DownloadManagerState {
  queue: string[];
  items: Map<string, DownloadItem>;
}

const globalForDownloads = globalThis as unknown as {
  __downloadManager?: DownloadManagerState;
};

function getState(): DownloadManagerState {
  if (!globalForDownloads.__downloadManager) {
    globalForDownloads.__downloadManager = {
      queue: [],
      items: new Map(),
    };
  }
  return globalForDownloads.__downloadManager;
}

function computeProgress(downloadedBytes: number, totalBytes: number): number {
  if (totalBytes <= 0) return 0;
  return Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
}

function serializeItem(item: DownloadItem): DownloadItem {
  return { ...item, progress: computeProgress(item.downloadedBytes, item.totalBytes) };
}

export async function GET() {
  const state = getState();
  const items = state.queue
    .map((id) => state.items.get(id))
    .filter((item): item is DownloadItem => Boolean(item))
    .map(serializeItem);

  return NextResponse.json({ items });
}

export async function POST(request: NextRequest) {
  const state = getState();
  let body: { url?: string; filename?: string; totalBytes?: number; resumable?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.url || typeof body.url !== "string") {
    return NextResponse.json({ error: "url is required" }, { status: 400 });
  }

  const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  const item: DownloadItem = {
    id,
    url: body.url,
    filename: body.filename || body.url.split("/").pop() || id,
    status: "queued",
    totalBytes: typeof body.totalBytes === "number" ? body.totalBytes : 0,
    downloadedBytes: 0,
    progress: 0,
    resumable: body.resumable !== false,
    createdAt: now,
    updatedAt: now,
  };

  state.items.set(id, item);
  state.queue.push(id);

  return NextResponse.json({ item: serializeItem(item) }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const state = getState();
  let body: {
    id?: string;
    action?: "start" | "pause" | "resume" | "complete" | "fail";
    downloadedBytes?: number;
    totalBytes?: number;
    error?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.id || !body.action) {
    return NextResponse.json({ error: "id and action are required" }, { status: 400 });
  }

  const item = state.items.get(body.id);
  if (!item) {
    return NextResponse.json({ error: "Download not found" }, { status: 404 });
  }

  switch (body.action) {
    case "start":
      item.status = "downloading";
      break;
    case "pause":
      item.status = "paused";
      break;
    case "resume":
      if (!item.resumable) {
        return NextResponse.json({ error: "Download is not resumable" }, { status: 409 });
      }
      item.status = "downloading";
      break;
    case "complete":
      item.status = "completed";
      if (item.totalBytes > 0) item.downloadedBytes = item.totalBytes;
      break;
    case "fail":
      item.status = "failed";
      item.error = body.error || "Download failed";
      break;
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  if (typeof body.totalBytes === "number") item.totalBytes = body.totalBytes;
  if (typeof body.downloadedBytes === "number") {
    item.downloadedBytes = Math.max(0, body.downloadedBytes);
  }
  item.progress = computeProgress(item.downloadedBytes, item.totalBytes);
  item.updatedAt = Date.now();

  return NextResponse.json({ item: serializeItem(item) });
}

export async function DELETE(request: NextRequest) {
  const state = getState();
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }

  if (!state.items.has(id)) {
    return NextResponse.json({ error: "Download not found" }, { status: 404 });
  }

  state.items.delete(id);
  state.queue = state.queue.filter((queuedId) => queuedId !== id);

  return NextResponse.json({ success: true });
}
