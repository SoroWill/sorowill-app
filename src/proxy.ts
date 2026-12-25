import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { normalizeHost, parseDomainList, resolveCanonicalRedirect } from '@/lib/branding';
import { createMiddlewarePipeline, type Middleware } from '@/lib/middleware';
import { verifyReplayProtection } from '@/lib/replayProtection';

/**
 * Edge-compatible proxy (Next.js 16 renamed the `middleware` file convention
 * to `proxy`; only one such file is allowed per app).
 *
 * Runs on the Edge Runtime (Cloudflare Workers / Vercel Edge Functions), so
 * it must only rely on Web-standard APIs (Request, Response, URL, crypto).
 *
 * Order: custom-domain redirect (#880) runs first and short-circuits on a
 * redirect, so aliased hosts never pay for signing/rate-limit checks meant
 * for the canonical host; everything else goes through the middleware
 * pipeline (request signing, rate limiting, edge marker).
 */
export const config = {
  // Skip static assets, image optimisation and the favicon/app icons; they
  // never need a domain redirect or the pipeline checks below.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.svg|logo.svg).*)'],
};

// Read at module scope so the values are inlined for the edge runtime (#880).
const CANONICAL_HOST = process.env.BRAND_CANONICAL_HOST || '';
const ALIASES = parseDomainList(process.env.BRAND_DOMAIN_ALIASES);

// Routes whose requests must carry a timestamp, nonce and signature (#1035).
const SIGNED_ROUTE_PREFIXES = ['/api/mobile-sync', '/api/cross-device-signin'];

function isSignedRoute(pathname: string): boolean {
  return SIGNED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Rejects unsigned/invalid requests to routes that require request signing (#1035). */
const replayProtection: Middleware = ({ request }, next) => {
  const pathname = new URL(request.url).pathname;
  if (isSignedRoute(pathname)) {
    const secret = process.env.SOROWILL_REQUEST_SIGNING_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: { code: 'server_error', message: 'Request signing is not configured' } },
        { status: 500 },
      );
    }
    // The body is not read here (the edge runtime cannot consume it for the
    // route), so the signature covers method, path, timestamp and nonce.
    const check = verifyReplayProtection(request, '', { secret });
    if (!check.ok) {
      return NextResponse.json(
        { error: { code: 'unauthorized', message: `Request rejected: ${check.reason}` } },
        { status: 401 },
      );
    }
  }
  return next();
};

/**
 * App-wide rate limiting (#1037).
 *
 * A sliding-window counter per (client, route) pair. Kept local to the edge
 * proxy because `src/lib/rate-limit.ts` is a Node module and cannot be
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

function clientKey(request: Request): string {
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

/** Enforces the sliding-window rate limit and stamps `X-RateLimit-*` headers on the response. */
const rateLimit: Middleware = ({ request }, next) => {
  const pathname = new URL(request.url).pathname;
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

  return next().then((response) => {
    for (const [name, value] of Object.entries(rateHeaders)) {
      response.headers.set(name, value);
    }
    return response;
  });
};

/** Marks the response so downstream handlers/tests can see the edge runtime ran, and stamps the effective host (#880). */
const edgeRuntimeMarker: Middleware = ({ request }, next) => {
  const response = NextResponse.next();
  response.headers.set('x-edge-runtime', 'edge');
  response.headers.set('x-edge-path', new URL(request.url).pathname);
  response.headers.set('x-sorowill-host', normalizeHost(request.headers.get('host')));
  return next().then(() => response);
};

const pipeline = createMiddlewarePipeline(
  [replayProtection, rateLimit, edgeRuntimeMarker],
  () => NextResponse.next(),
);

export function proxy(request: NextRequest): Promise<NextResponse> | NextResponse {
  // Custom domain enforcement (#880): aliased hosts get redirected to the
  // canonical host before anything else runs. SSL is terminated by the
  // hosting platform, so no certificate handling happens here. See
  // `docs/CUSTOM_DOMAIN.md`.
  const { redirect, target } = resolveCanonicalRedirect(request.nextUrl, CANONICAL_HOST, ALIASES);
  if (redirect && target) {
    return NextResponse.redirect(target, 308);
  }

  return pipeline.handle(request) as Promise<NextResponse>;
}

export default proxy;
