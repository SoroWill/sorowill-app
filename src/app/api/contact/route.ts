import { NextRequest, NextResponse } from 'next/server';

const DEDUP_WINDOW_MS = 5000;

interface DedupEntry {
  promise: Promise<NextResponse>;
  timestamp: number;
}

const inFlight = new Map<string, DedupEntry>();

function getDedupKey(request: NextRequest, body: string): string {
  return `${request.method}:${request.nextUrl.pathname}:${body}`;
}

function pruneExpired(now: number): void {
  for (const [key, entry] of inFlight) {
    if (now - entry.timestamp > DEDUP_WINDOW_MS) {
      inFlight.delete(key);
    }
  }
}

async function handleContact(request: NextRequest, body: string): Promise<NextResponse> {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { name, email, message } = payload as {
    name?: string;
    email?: string;
    message?: string;
  };

  if (!name || !email || !message) {
    return NextResponse.json(
      { error: 'Missing required fields: name, email, message' },
      { status: 400 }
    );
  }

  return NextResponse.json({ success: true }, { status: 200 });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = await request.text();
  const now = Date.now();
  pruneExpired(now);

  const key = getDedupKey(request, body);
  const existing = inFlight.get(key);

  if (existing && now - existing.timestamp <= DEDUP_WINDOW_MS) {
    const response = await existing.promise;
    return response.clone();
  }

  const promise = handleContact(request, body);
  inFlight.set(key, { promise, timestamp: now });

  try {
    const response = await promise;
    return response.clone();
  } finally {
    const entry = inFlight.get(key);
    if (entry && entry.promise === promise) {
      inFlight.delete(key);
    }
  }
}
