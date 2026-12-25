import { NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { dispatchDueReminders } from '@/lib/reminders/dispatch';
import { apiError } from '@/lib/errors';
import { withCorrelationId } from '@/lib/correlation';

export const dynamic = 'force-dynamic';

/**
 * @openapi GET
 * {
 *   "summary": "Send due reminders (GET)",
 *   "description": "Sends the reminder emails that are due. Meant for a scheduled job. Needs `Authorization: Bearer <CRON_SECRET>` and is refused when CRON_SECRET is not set. Unlike POST, GET answers 500 instead of 401 when CRON_SECRET is not set.",
 *   "tags": [
 *     "Reminders"
 *   ],
 *   "security": [
 *     {
 *       "cronBearer": []
 *     }
 *   ],
 *   "responses": {
 *     "200": {
 *       "description": "The reminder run finished.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "type": "object",
 *             "properties": {
 *               "sent": {
 *                 "type": "integer"
 *               },
 *               "skipped": {
 *                 "type": "integer"
 *               },
 *               "errors": {
 *                 "type": "array",
 *                 "items": {
 *                   "type": "string"
 *                 }
 *               }
 *             }
 *           },
 *           "example": {
 *             "sent": 3,
 *             "skipped": 1,
 *             "errors": []
 *           }
 *         }
 *       }
 *     },
 *     "401": {
 *       "description": "The bearer token is missing or wrong.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "$ref": "#/components/schemas/Error"
 *           },
 *           "example": {
 *             "error": "Unauthorized"
 *           }
 *         }
 *       }
 *     },
 *     "500": {
 *       "description": "CRON_SECRET is not set on the server.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "type": "object",
 *             "properties": {
 *               "sent": {
 *                 "type": "integer"
 *               },
 *               "skipped": {
 *                 "type": "integer"
 *               },
 *               "errors": {
 *                 "type": "array",
 *                 "items": {
 *                   "type": "string"
 *                 }
 *               }
 *             }
 *           },
 *           "example": {
 *             "sent": 0,
 *             "skipped": 0,
 *             "errors": [
 *               "Server misconfigured: CRON_SECRET is not set"
 *             ]
 *           }
 *         }
 *       }
 *     }
 *   }
 * }
 */

/**
 * @openapi POST
 * {
 *   "summary": "Send due reminders (POST)",
 *   "description": "Sends the reminder emails that are due. Meant for a scheduled job. Needs `Authorization: Bearer <CRON_SECRET>` and is refused when CRON_SECRET is not set.",
 *   "tags": [
 *     "Reminders"
 *   ],
 *   "security": [
 *     {
 *       "cronBearer": []
 *     }
 *   ],
 *   "responses": {
 *     "200": {
 *       "description": "The reminder run finished.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "type": "object",
 *             "properties": {
 *               "sent": {
 *                 "type": "integer"
 *               },
 *               "skipped": {
 *                 "type": "integer"
 *               },
 *               "errors": {
 *                 "type": "array",
 *                 "items": {
 *                   "type": "string"
 *                 }
 *               }
 *             }
 *           },
 *           "example": {
 *             "sent": 3,
 *             "skipped": 1,
 *             "errors": []
 *           }
 *         }
 *       }
 *     },
 *     "401": {
 *       "description": "The bearer token is missing or wrong, or CRON_SECRET is not set.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "$ref": "#/components/schemas/Error"
 *           },
 *           "example": {
 *             "error": "Unauthorized"
 *           }
 *         }
 *       }
 *     }
 *   }
 * }
 */

/**
 * Minimum recommended length for CRON_SECRET.
 *
 * A short secret has low entropy, so even a timing-safe comparison offers
 * little protection against brute-force guessing. 32 characters of random
 * data provides ~192 bits of entropy when drawn from a 62-char alphabet.
 */
const MIN_CRON_SECRET_LENGTH = 32;

/**
 * Timing window (ms) during which identical dispatch requests are deduplicated.
 * Concurrent callers share the in-flight promise; sequential callers within
 * this window receive the cached result instead of re-running the dispatch.
 */
const DEDUP_WINDOW_MS = 30_000;

interface DedupEntry {
  promise: Promise<unknown>;
  expiresAt: number;
}

const dedupCache = new Map<string, DedupEntry>();

/** Test-only escape hatch: clears in-flight/cached dedup entries. */
export function resetDedupCache(): void {
  dedupCache.clear();
}

/**
 * Deduplicate identical requests within a timing window.
 *
 * The cache key is derived from the request method and URL so that identical
 * requests collapse onto a single execution. Entries are evicted once the
 * window elapses, and failed executions are removed immediately so callers
 * can retry.
 */
function dedupeRequest<T>(
  key: string,
  execute: () => Promise<T>,
  windowMs: number = DEDUP_WINDOW_MS,
): Promise<T> {
  const now = Date.now();
  const existing = dedupCache.get(key);

  if (existing && existing.expiresAt > now) {
    return existing.promise as Promise<T>;
  }

  const promise = execute().catch((error) => {
    dedupCache.delete(key);
    throw error;
  });

  dedupCache.set(key, { promise, expiresAt: now + windowMs });

  // Best-effort cleanup so the map does not grow unbounded.
  setTimeout(() => {
    const entry = dedupCache.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      dedupCache.delete(key);
    }
  }, windowMs).unref?.();

  return promise;
}

/**
 * Warn (once per invocation) when the configured secret is too short.
 * Weak secrets undermine the timing-safe comparison below.
 */
function warnIfSecretTooShort(secret: string): void {
  if (secret.length < MIN_CRON_SECRET_LENGTH) {
    console.warn(
      `[reminders/dispatch] CRON_SECRET is only ${secret.length} characters long; ` +
        `a weak secret undermines the timing-safe comparison. ` +
        `Use at least ${MIN_CRON_SECRET_LENGTH} random characters (e.g. \`openssl rand -hex 32\`).`,
    );
  }
}

/**
 * Constant-time comparison of two strings.
 *
 * V8's `===`/`!==` short-circuits on the first mismatched byte, which leaks
 * how many leading characters of a guessed secret are correct. We hash both
 * sides to a fixed-length digest first so that inputs of differing lengths
 * can still be compared with `crypto.timingSafeEqual` without throwing.
 */
function constantTimeEqual(a: string, b: string): boolean {
  const aHash = createHash('sha256').update(a).digest();
  const bHash = createHash('sha256').update(b).digest();
  return timingSafeEqual(aHash, bHash);
}

/**
 * Stream a dispatch result as newline-delimited JSON chunks.
 *
 * The first chunk carries the summary counts; each subsequent chunk carries
 * an individual error entry so large error lists are delivered incrementally
 * instead of buffering the whole payload. If the producer throws before any
 * chunk is written, the error is surfaced as a final `error` chunk so the
 * client can recover without a broken connection.
 */
function streamDispatchResult(
  execute: () => Promise<{ sent: number; skipped: number; errors: string[] }>,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const result = await execute();
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ sent: result.sent, skipped: result.skipped })}\n`,
          ),
        );
        for (const error of result.errors) {
          controller.enqueue(encoder.encode(`${JSON.stringify({ error })}\n`));
        }
        controller.enqueue(encoder.encode(`${JSON.stringify({ done: true })}\n`));
        controller.close();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        controller.enqueue(encoder.encode(`${JSON.stringify({ error: message })}\n`));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function dispatchAndRespond(request: Request): Promise<Response> {
  const dedupKey = `${request.method}:${new URL(request.url).pathname}`;
  const run = () => dedupeRequest(dedupKey, () => dispatchDueReminders());

  // Stream by default (so a cron caller gets incremental, crash-recoverable
  // output without needing to opt in); only skip it when the caller
  // explicitly asks for plain JSON and nothing else.
  const accept = request.headers.get('accept') ?? '';
  const wantsStream = !(accept.includes('application/json') && !accept.includes('application/x-ndjson'));

  if (wantsStream) {
    return streamDispatchResult(run);
  }

  return NextResponse.json(await run());
}

async function handleDispatch(request: Request) {
  const expectedToken = process.env.CRON_SECRET;

  // Fail closed: if CRON_SECRET is not configured, reject the request rather
  // than skipping the auth check and exposing the endpoint publicly.
  if (!expectedToken) {
    return apiError('UNAUTHORIZED', 'Unauthorized', 401);
  }

  warnIfSecretTooShort(expectedToken);

  const authHeader = request.headers.get('authorization') ?? '';
  const expectedHeader = `Bearer ${expectedToken}`;

  if (!constantTimeEqual(authHeader, expectedHeader)) {
    return apiError('UNAUTHORIZED', 'Unauthorized', 401);
  }

  return dispatchAndRespond(request);
}

async function handleGET(request: Request) {
  const expectedToken = process.env.CRON_SECRET;

  // Fail closed: if CRON_SECRET is not configured, reject the request rather
  // than skipping the auth check and exposing the endpoint publicly.
  if (!expectedToken) {
    return apiError(
      'INTERNAL_ERROR',
      'Server misconfigured: CRON_SECRET is not set',
      500,
    );
  }

  warnIfSecretTooShort(expectedToken);

  const authHeader = request.headers.get('authorization') ?? '';
  const expectedHeader = `Bearer ${expectedToken}`;

  if (!constantTimeEqual(authHeader, expectedHeader)) {
    return apiError('UNAUTHORIZED', 'Unauthorized', 401);
  }

  return dispatchAndRespond(request);
}

async function handlePOST(request: Request) {
  return handleDispatch(request);
}

export const GET = withCorrelationId(handleGET);
export const POST = withCorrelationId(handlePOST);
