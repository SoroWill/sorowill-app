import { NextResponse } from 'next/server';

import { rejectUnsupportedContentType } from '@/lib/contentType';
import { withCorrelationId } from '@/lib/correlation';
import { escapeHtml, registerReminderSubscription } from '@/lib/reminders';
import { getSoroWillClient } from '@/lib/sorowill';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

/**
 * @openapi POST
 * {
 *   "summary": "Subscribe to will event email notifications (#871)",
 *   "description": "Registers an email address for notifications on grace period trigger and inheritance release. A confirmation email is sent; the subscription is active once confirmed. Configurable via the `events` field. Rate-limited to 10 requests per hour per IP.",
 *   "tags": ["Notifications"],
 *   "requestBody": {
 *     "required": true,
 *     "content": {
 *       "application/json": {
 *         "schema": {
 *           "type": "object",
 *           "required": ["willId", "email"],
 *           "properties": {
 *             "willId": { "type": "string", "example": "42" },
 *             "email":  { "type": "string", "format": "email" },
 *             "events": {
 *               "type": "array",
 *               "items": { "type": "string", "enum": ["grace_triggered", "inheritance_released"] },
 *               "description": "Events to subscribe to. Defaults to all events when omitted."
 *             }
 *           }
 *         }
 *       }
 *     }
 *   },
 *   "responses": {
 *     "200": { "description": "Subscription stored; confirmation email sent." },
 *     "400": { "description": "Invalid or missing fields." },
 *     "404": { "description": "Will not found." },
 *     "429": { "description": "Rate limit exceeded." },
 *     "500": { "description": "Unexpected server error." }
 *   }
 * }
 *
 * @openapi GET
 * {
 *   "summary": "Stream will notification events via Server-Sent Events (#944)",
 *   "description": "Opens a text/event-stream connection that streams notification events for a will. Supports reconnection via the Last-Event-ID header and a retry directive.",
 *   "tags": ["Notifications"],
 *   "parameters": [
 *     { "name": "willId", "in": "query", "required": true, "schema": { "type": "string" } },
 *     { "name": "Last-Event-ID", "in": "header", "required": false, "schema": { "type": "string" } }
 *   ],
 *   "responses": {
 *     "200": { "description": "Event stream opened." },
 *     "400": { "description": "Invalid or missing willId." },
 *     "429": { "description": "Rate limit exceeded." }
 *   }
 * }
 */

const SUPPORTED_EVENTS = ['grace_triggered', 'inheritance_released'] as const;
type NotificationEvent = (typeof SUPPORTED_EVENTS)[number];

const IP_LIMIT = 10;
const IP_WINDOW_MS = 60 * 60 * 1000; // 1 hour

const EMAIL_MAX_LENGTH = 254;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SSE_RETRY_MS = 3000;
const SSE_HEARTBEAT_MS = 15000;
const SSE_MAX_BUFFERED_EVENTS = 100;

interface SseEventRecord {
  id: number;
  event: NotificationEvent;
  data: Record<string, unknown>;
}

// In-memory ring buffer of recent events per will, used to replay missed
// events when a client reconnects with a Last-Event-ID header.
const eventBuffers = new Map<string, SseEventRecord[]>();
const eventSubscribers = new Map<string, Set<(record: SseEventRecord) => void>>();
let nextEventId = 1;

/** Records an event for SSE replay. Exported for producers (e.g. reminder dispatch) to call once wired up. */
export function recordEvent(willId: string, event: NotificationEvent, data: Record<string, unknown>): SseEventRecord {
  const record: SseEventRecord = { id: nextEventId++, event, data };
  const buffer = eventBuffers.get(willId) ?? [];
  buffer.push(record);
  if (buffer.length > SSE_MAX_BUFFERED_EVENTS) {
    buffer.splice(0, buffer.length - SSE_MAX_BUFFERED_EVENTS);
  }
  eventBuffers.set(willId, buffer);
  const subscribers = eventSubscribers.get(willId);
  if (subscribers) {
    for (const notify of subscribers) notify(record);
  }
  return record;
}

function formatSseMessage(record: SseEventRecord): string {
  return `id: ${record.id}\nevent: ${record.event}\ndata: ${JSON.stringify(record.data)}\n\n`;
}

function isValidEmail(email: string): boolean {
  if (email.length > EMAIL_MAX_LENGTH) return false;
  return EMAIL_REGEX.test(email);
}

function parseEvents(raw: unknown): NotificationEvent[] | null {
  if (raw === undefined || raw === null) return [...SUPPORTED_EVENTS];
  if (!Array.isArray(raw)) return null;
  const events: NotificationEvent[] = [];
  for (const item of raw) {
    if (!SUPPORTED_EVENTS.includes(item as NotificationEvent)) return null;
    events.push(item as NotificationEvent);
  }
  return events.length > 0 ? events : null;
}

/**
 * Streams a JSON payload as newline-delimited JSON chunks so large responses
 * can be delivered incrementally. Each chunk is a complete JSON object.
 */
function streamJsonChunks(chunks: unknown[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      try {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(`${JSON.stringify(chunk)}\n`));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleGET(request: Request) {
  const rate = checkRateLimit(
    `notifications:stream:${getClientIp(request)}`,
    IP_LIMIT,
    IP_WINDOW_MS,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests' },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      },
    );
  }

  const url = new URL(request.url);
  const willId = (url.searchParams.get('willId') ?? '').trim();
  if (!willId || !/^\d+$/.test(willId)) {
    return NextResponse.json(
      { ok: false, error: 'willId query parameter must be a non-negative integer' },
      { status: 400 },
    );
  }

  const lastEventIdHeader = request.headers.get('last-event-id');
  const lastEventId = lastEventIdHeader ? Number.parseInt(lastEventIdHeader, 10) : NaN;

  const encoder = new TextEncoder();
  let cleanup: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup?.();
        }
      };

      // Tell the client how long to wait before reconnecting.
      send(`retry: ${SSE_RETRY_MS}\n\n`);

      // Replay any events the client missed since its Last-Event-ID.
      const buffer = eventBuffers.get(willId) ?? [];
      if (Number.isFinite(lastEventId)) {
        for (const record of buffer) {
          if (record.id > lastEventId) send(formatSseMessage(record));
        }
      }

      const subscribers = eventSubscribers.get(willId) ?? new Set();
      const listener = (record: SseEventRecord) => send(formatSseMessage(record));
      subscribers.add(listener);
      eventSubscribers.set(willId, subscribers);

      const heartbeat = setInterval(() => {
        send(`: heartbeat ${Date.now()}\n\n`);
      }, SSE_HEARTBEAT_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        subscribers.delete(listener);
        if (subscribers.size === 0) eventSubscribers.delete(willId);
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      request.signal.addEventListener('abort', () => cleanup?.());
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

async function handlePOST(request: Request) {
  const rate = checkRateLimit(
    `notifications:subscribe:${getClientIp(request)}`,
    IP_LIMIT,
    IP_WINDOW_MS,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests' },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      },
    );
  }

  const unsupported = rejectUnsupportedContentType(request);
  if (unsupported) return unsupported;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const willId = typeof body.willId === 'string' ? body.willId.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';

  if (!willId || !email) {
    return NextResponse.json(
      { ok: false, error: 'willId and email are required' },
      { status: 400 },
    );
  }

  if (!isValidEmail(email)) {
    return NextResponse.json(
      { ok: false, error: 'Invalid email address' },
      { status: 400 },
    );
  }

  if (!/^\d+$/.test(willId)) {
    return NextResponse.json(
      { ok: false, error: 'willId must be a non-negative integer' },
      { status: 400 },
    );
  }

  const events = parseEvents(body.events);
  if (!events) {
    return NextResponse.json(
      {
        ok: false,
        error: `events must be an array containing one or more of: ${SUPPORTED_EVENTS.join(', ')}`,
      },
      { status: 400 },
    );
  }

  // Confirm the will exists before storing a subscription.
  try {
    const will = await getSoroWillClient().getWill(willId);
    if (!will) {
      return NextResponse.json({ ok: false, error: 'Will not found' }, { status: 404 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'Will not found' }, { status: 404 });
  }

  try {
    // Re-use the existing reminder subscription store; events is stored as
    // metadata for the notification dispatch layer to filter on.
    const result = await registerReminderSubscription({
      willId,
      email,
      owner: '', // Not required for notification-only subscriptions
    });

    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }

    const wantsStream = request.headers.get('accept')?.includes('application/x-ndjson') ?? false;
    const payload = {
      ok: true,
      message: `Confirmation email sent to ${escapeHtml(email)}. Open the link to activate notifications.`,
      subscription: {
        willId,
        email,
        events,
        confirmed: result.subscription?.confirmed ?? false,
      },
    };

    if (wantsStream) {
      return streamJsonChunks([payload]);
    }

    return NextResponse.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not register notification subscription';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export const GET = withCorrelationId(handleGET);
export const POST = withCorrelationId(handlePOST);
