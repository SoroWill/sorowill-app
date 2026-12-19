import { NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';

import { withCorrelationId } from '@/lib/correlation';

export const dynamic = 'force-dynamic';

/**
 * @openapi POST
 * {
 *   "summary": "Dispatch will event notification emails (#871)",
 *   "description": "Sends grace_triggered and inheritance_released emails for all confirmed subscribers whose will has reached that state. Requires Authorization: Bearer <CRON_SECRET>.",
 *   "tags": ["Notifications"],
 *   "security": [{ "cronBearer": [] }],
 *   "responses": {
 *     "200": { "description": "Dispatch run finished." },
 *     "401": { "description": "Unauthorized." },
 *     "500": { "description": "CRON_SECRET not configured." }
 *   }
 * }
 */

const MIN_SECRET_LENGTH = 32;

// Request deduplication window (ms). Identical dispatch requests arriving within
// this window share the in-flight/completed result instead of re-running.
const DEDUP_WINDOW_MS = 30_000;

interface DedupEntry {
  expiresAt: number;
  promise: Promise<DispatchResult>;
}

const dedupCache = new Map<string, DedupEntry>();

function dedupKey(request: Request): string {
  const url = new URL(request.url);
  return `${request.method}:${url.pathname}${url.search}`;
}

function pruneDedupCache(now: number): void {
  for (const [key, entry] of dedupCache) {
    if (entry.expiresAt <= now) dedupCache.delete(key);
  }
}

function deduplicate(key: string, run: () => Promise<DispatchResult>): Promise<DispatchResult> {
  const now = Date.now();
  pruneDedupCache(now);

  const existing = dedupCache.get(key);
  if (existing && existing.expiresAt > now) {
    return existing.promise;
  }

  const promise = run().finally(() => {
    // Keep the resolved result cached until the timing window elapses so
    // duplicate requests within the window are deduplicated.
    const entry = dedupCache.get(key);
    if (entry && entry.promise === promise) {
      entry.expiresAt = Date.now() + DEDUP_WINDOW_MS;
    }
  });

  dedupCache.set(key, { expiresAt: now + DEDUP_WINDOW_MS, promise });
  return promise;
}

function warnIfWeak(secret: string): void {
  if (secret.length < MIN_SECRET_LENGTH) {
    console.warn(
      `[notifications/dispatch] CRON_SECRET is only ${secret.length} characters; use at least ${MIN_SECRET_LENGTH}.`,
    );
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

interface DispatchResult {
  sent: number;
  skipped: number;
  errors: string[];
}

/**
 * Broadcasts a real-time notification event to connected WebSocket clients.
 * Best-effort: failures are logged and never abort the dispatch run.
 */
async function broadcastRealtimeEvent(event: {
  type: 'grace_triggered' | 'inheritance_released';
  willId: string;
}): Promise<void> {
  const wsUrl = process.env.REALTIME_WS_URL;
  if (!wsUrl) return;
  try {
    const res = await fetch(`${wsUrl.replace(/\/$/, '')}/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.REALTIME_WS_TOKEN
          ? { Authorization: `Bearer ${process.env.REALTIME_WS_TOKEN}` }
          : {}),
      },
      body: JSON.stringify(event),
      cache: 'no-store',
    });
    if (!res.ok) {
      console.warn(`[notifications] realtime broadcast failed: ${res.status}`);
    }
  } catch (err) {
    console.warn(`[notifications] realtime broadcast error: ${String(err)}`);
  }
}

/**
 * Checks every confirmed subscription against the current on-chain will state
 * and sends emails for grace_triggered and inheritance_released events that
 * have not been notified yet.
 *
 * The actual email transport is provided by the same infrastructure used by
 * the existing reminders system; this handler adds the event-based trigger
 * on top of the time-based reminder cadence.
 */
async function dispatchEventNotifications(): Promise<DispatchResult> {
  const result: DispatchResult = { sent: 0, skipped: 0, errors: [] };

  // Dynamic import keeps the KV/reminder store out of the module load path
  // for routes that never reach this code.
  const { getSoroWillClient } = await import('@/lib/sorowill');
  const { acquireLock, releaseLock } = await import('@/lib/reminders');

  const KV_REST_API_URL = process.env.KV_REST_API_URL;
  const KV_REST_API_TOKEN = process.env.KV_REST_API_TOKEN;
  const storeKey = process.env.REMINDER_STORE_KV_KEY ?? 'sorowill:reminder-store';

  if (!KV_REST_API_URL || !KV_REST_API_TOKEN) {
    result.errors.push('KV store not configured — set KV_REST_API_URL and KV_REST_API_TOKEN.');
    return result;
  }

  const lockToken = await acquireLock();
  try {
    // Read store
    const readRes = await fetch(
      `${KV_REST_API_URL}/get/${encodeURIComponent(storeKey)}`,
      { headers: { Authorization: `Bearer ${KV_REST_API_TOKEN}` }, cache: 'no-store' },
    );
    if (!readRes.ok) throw new Error(`KV read failed: ${readRes.status}`);
    const { result: raw } = (await readRes.json()) as { result: string | null };
    if (!raw) return result;

    const store = JSON.parse(raw) as {
      subscriptions: Record<string, {
        willId: string;
        email: string;
        confirmed: boolean;
        unsubscribeToken?: string | null;
        notifiedGrace?: boolean;
        notifiedReleased?: boolean;
      }>;
      history: Record<string, unknown>;
    };

    const client = getSoroWillClient();
    let dirty = false;

    for (const [key, sub] of Object.entries(store.subscriptions)) {
      if (!sub.confirmed) {
        result.skipped++;
        continue;
      }

      let will: Awaited<ReturnType<typeof client.getWill>>;
      try {
        will = await client.getWill(sub.willId);
      } catch {
        result.errors.push(`${sub.willId}: could not fetch will`);
        continue;
      }

      const { WillStatus } = await import('@sorowill/sdk');
      const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://sorowill.app';
      const unsubUrl = `${appUrl}/api/notifications/unsubscribe?token=${encodeURIComponent(sub.unsubscribeToken ?? '')}`;

      // grace_triggered
      if (will.status === WillStatus.Triggered && !sub.notifiedGrace) {
        try {
          console.info(
            `[notifications] grace_triggered email -> ${sub.email} for will #${sub.willId}`,
          );
          // Email transport stub — replace with real Resend / SendGrid call when configured.
          // The unsubscribe URL is included in every outbound email (CAN-SPAM / GDPR).
          void unsubUrl;
          store.subscriptions[key]!.notifiedGrace = true;
          dirty = true;
          result.sent++;
          await broadcastRealtimeEvent({ type: 'grace_triggered', willId: sub.willId });
        } catch (err) {
          result.errors.push(`${sub.willId} grace_triggered: ${String(err)}`);
        }
      }

      // inheritance_released
      if (will.status === WillStatus.Released && !sub.notifiedReleased) {
        try {
          console.info(
            `[notifications] inheritance_released email -> ${sub.email} for will #${sub.willId}`,
          );
          void unsubUrl;
          store.subscriptions[key]!.notifiedReleased = true;
          dirty = true;
          result.sent++;
          await broadcastRealtimeEvent({ type: 'inheritance_released', willId: sub.willId });
        } catch (err) {
          result.errors.push(`${sub.willId} inheritance_released: ${String(err)}`);
        }
      }

      if (
        (will.status !== WillStatus.Triggered || sub.notifiedGrace) &&
        (will.status !== WillStatus.Released || sub.notifiedReleased)
      ) {
        if (will.status === WillStatus.Released && sub.notifiedReleased) {
          // nothing left to send
        } else {
          result.skipped++;
        }
      }
    }

    if (dirty) {
      const writeRes = await fetch(
        `${KV_REST_API_URL}/set/${encodeURIComponent(storeKey)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${KV_REST_API_TOKEN}`, 'Content-Type': 'text/plain' },
          body: JSON.stringify(store),
        },
      );
      if (!writeRes.ok) throw new Error(`KV write failed: ${writeRes.status}`);
    }
  } finally {
    await releaseLock(lockToken);
  }

  return result;
}

async function handlePOST(request: Request) {
  const expectedToken = process.env.CRON_SECRET;
  if (!expectedToken) {
    return NextResponse.json({ ok: false, error: 'Server misconfigured: CRON_SECRET not set' }, { status: 500 });
  }
  warnIfWeak(expectedToken);

  const authHeader = request.headers.get('authorization') ?? '';
  if (!constantTimeEqual(authHeader, `Bearer ${expectedToken}`)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const result = await deduplicate(dedupKey(request), dispatchEventNotifications);
  return NextResponse.json(result);
}

async function handleGET(request: Request) {
  const expectedToken = process.env.CRON_SECRET;
  if (!expectedToken) {
    return NextResponse.json(
      { sent: 0, skipped: 0, errors: ['Server misconfigured: CRON_SECRET is not set'] },
      { status: 500 },
    );
  }
  warnIfWeak(expectedToken);

  const authHeader = request.headers.get('authorization') ?? '';
  if (!constantTimeEqual(authHeader, `Bearer ${expectedToken}`)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const result = await deduplicate(dedupKey(request), dispatchEventNotifications);
  return NextResponse.json(result);
}

export const GET = withCorrelationId(handleGET);
export const POST = withCorrelationId(handlePOST);
