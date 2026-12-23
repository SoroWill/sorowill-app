import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { verifyReplayProtection } from '@/lib/replayProtection';

/**
 * Edge-compatible middleware.
 *
 * Runs on the Edge Runtime (Cloudflare Workers / Vercel Edge Functions),
 * so it must only rely on Web-standard APIs (Request, Response, URL, crypto).
 */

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

// Routes whose requests must carry a timestamp, nonce and signature (#1035).
const SIGNED_ROUTE_PREFIXES = ['/api/mobile-sync', '/api/cross-device-signin'];

function isSignedRoute(pathname: string): boolean {
  return SIGNED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function middleware(request: NextRequest): NextResponse {
  if (isSignedRoute(request.nextUrl.pathname)) {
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
