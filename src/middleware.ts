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

export function middleware(request: NextRequest): NextResponse {
  const response = NextResponse.next();

  // Expose the edge runtime marker so downstream handlers/tests can verify
  // that requests passed through the edge middleware.
  response.headers.set('x-edge-runtime', 'edge');
  response.headers.set('x-edge-path', request.nextUrl.pathname);

  return response;
}

export default middleware;
