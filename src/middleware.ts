import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Edge-compatible middleware.
 *
 * Runs on the Edge Runtime (Cloudflare Workers / Vercel Edge Functions),
 * so it must only rely on Web-standard APIs (Request, Response, URL, crypto).
 */
export const config = {
  // Match all routes except Next.js internals and static assets.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

/**
 * App-wide rate limiting (#1037).
 *
 * A sliding-window counter per (client, route) pair. Kept local to the edge
 * middleware because `src/lib/rate-limit.ts` is a Node module and cannot be
 * imported into the Edge Runtime. Rules are configurable through environment
 * variables, resolved once at module scope so they are inlined for the edge:
 *
 *   RATE_LIMIT_APP_MAX        (default: 120)
 *   RATE_LIMIT_APP_WINDOW_MS  (default: 60000)
 *   RATE_LIMIT_API_MAX        (default: 60)   — applies to /api/* routes
 *   RATE_LIMIT_API_WINDOW_MS  (default: 60000)
 */
interface RateLimitRule {
  max: number;
  windowMs: number;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

const APP_RULE: RateLimitRule = {
  max: parsePositiveInt(process.env.RATE_LIMIT_APP_MAX, 120),
  windowMs: parsePositiveInt(process.env.RATE_LIMIT_APP_WINDOW_MS, 60_000),
};

const API_RULE: RateLimitRule = {
  max: parsePositiveInt(process.env.RATE_LIMIT_API_MAX, 60),
  windowMs: parsePositiveInt(process.env.RATE_LIMIT_API_WINDOW_MS, 60_000),
};

/** Resolve the rule for a path: `/api/*` gets the API budget, everything else the app budget. */
export function getRuleForPath(pathname: string): RateLimitRule {
  return pathname.startsWith('/api/') ? API_RULE : APP_RULE;
}

interface SlidingWindow {
  /** Timestamps (ms) of requests inside the current window, oldest first. */
  hits: number[];
}

const windows = new Map<string, SlidingWindow>();

/** Clears every counter. Exported for tests. */
export function resetMiddlewareRateLimits(): void {
  windows.clear();
}

function clientKey(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip =
    forwarded?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    request.headers.get('cf-connecting-ip')?.trim();
  return ip || 'unknown';
}

export interface SlidingWindowResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the oldest hit leaves the window, for `Retry-After`. */
  retryAfterSeconds: number;
  /** Epoch seconds when the window fully resets. */
  resetAtSeconds: number;
}

/**
 * Record a hit and evaluate the sliding window for `key`.
 *
 * Unlike a fixed window, the window slides with each request: only hits newer
 * than `now - windowMs` count, so a client cannot burst across a boundary.
 */
export function checkSlidingWindow(
  key: string,
  rule: RateLimitRule,
  now: number = Date.now(),
): SlidingWindowResult {
  const cutoff = now - rule.windowMs;
  const entry = windows.get(key) ?? { hits: [] };
  // Drop hits that have aged out of the window.
  while (entry.hits.length > 0 && entry.hits[0] <= cutoff) entry.hits.shift();
  entry.hits.push(now);
  windows.set(key, entry);

  const count = entry.hits.length;
  const allowed = count <= rule.max;
  const oldest = entry.hits[0];
  const retryAfterMs = Math.max(0, oldest + rule.windowMs - now);

  return {
    allowed,
    limit: rule.max,
    remaining: Math.max(0, rule.max - count),
    retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    resetAtSeconds: Math.ceil((oldest + rule.windowMs) / 1000),
  };
}

export function middleware(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname;
  const rule = getRuleForPath(pathname);
  const key = `${clientKey(request)}|${pathname}`;
  const result = checkSlidingWindow(key, rule);

  const rateHeaders = {
    'X-RateLimit-Limit': String(result.limit),
    'X-RateLimit-Remaining': String(result.remaining),
    'X-RateLimit-Reset': String(result.resetAtSeconds),
  };

  if (!result.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.', retryAfterSeconds: result.retryAfterSeconds },
      {
        status: 429,
        headers: {
          ...rateHeaders,
          'Retry-After': String(result.retryAfterSeconds),
        },
      },
    );
  }

  const response = NextResponse.next();

  // Expose the edge runtime marker so downstream handlers/tests can verify
  // that requests passed through the edge middleware.
  response.headers.set('x-edge-runtime', 'edge');
  response.headers.set('x-edge-path', pathname);
  for (const [name, value] of Object.entries(rateHeaders)) {
    response.headers.set(name, value);
  }

  return response;
}

export default middleware;
