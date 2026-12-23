import { NextRequest } from 'next/server';

import { appObserver, type Subscription } from '@/lib/observer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export interface SSEEvent {
  id?: string;
  event?: string;
  data: string;
  retry?: number;
}

const encoder = new TextEncoder();

const HEARTBEAT_INTERVAL_MS = 15_000;
const RETRY_MS = 3_000;
const MAX_BUFFERED_EVENTS = 100;

const eventBuffer: SSEEvent[] = [];
let nextEventId = 1;

function formatEvent(event: SSEEvent): string {
  let message = '';
  if (event.id !== undefined) message += `id: ${event.id}\n`;
  if (event.event !== undefined) message += `event: ${event.event}\n`;
  if (event.retry !== undefined) message += `retry: ${event.retry}\n`;
  for (const line of event.data.split('\n')) {
    message += `data: ${line}\n`;
  }
  return `${message}\n`;
}

function parseLastEventId(header: string | null): number {
  if (!header) return 0;
  const parsed = Number.parseInt(header, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function publishEvent(event: Omit<SSEEvent, 'id'>): SSEEvent {
  const fullEvent: SSEEvent = { ...event, id: String(nextEventId++) };
  eventBuffer.push(fullEvent);
  if (eventBuffer.length > MAX_BUFFERED_EVENTS) {
    eventBuffer.shift();
  }
  // Notify observers subscribed through the app observer bus.
  void appObserver.publish(fullEvent.event ?? 'message', fullEvent);
  return fullEvent;
}

export function resetEventBuffer(): void {
  eventBuffer.length = 0;
  nextEventId = 1;
  appObserver.clear();
}

export async function GET(request: NextRequest): Promise<Response> {
  const lastEventId = parseLastEventId(request.headers.get('last-event-id'));

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        controller.enqueue(encoder.encode(chunk));
      };

      send(`retry: ${RETRY_MS}\n\n`);

      for (const event of eventBuffer) {
        if (Number(event.id) > lastEventId) {
          send(formatEvent(event));
        }
      }

      // Deliver live events published after this stream connected.
      const subscription: Subscription = appObserver.subscribe<SSEEvent>('*', (event) => {
        send(formatEvent(event));
      });

      const heartbeat = setInterval(() => {
        send(`: heartbeat ${Date.now()}\n\n`);
      }, HEARTBEAT_INTERVAL_MS);

      const cleanup = () => {
        clearInterval(heartbeat);
        subscription.unsubscribe();
        try {
          controller.close();
        } catch {
          // stream already closed
        }
      };

      request.signal.addEventListener('abort', cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
