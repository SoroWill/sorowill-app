import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { createMiddlewarePipeline, type Middleware } from '@/lib/middleware';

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

/** Marks the response so downstream handlers/tests can see the edge runtime ran. */
const edgeRuntimeMarker: Middleware = ({ request }, next) => {
  const response = NextResponse.next();
  response.headers.set('x-edge-runtime', 'edge');
  response.headers.set('x-edge-path', new URL(request.url).pathname);
  return next().then(() => response);
};

const pipeline = createMiddlewarePipeline([edgeRuntimeMarker], () => NextResponse.next());

export function middleware(request: NextRequest): Promise<NextResponse> {
  return pipeline.handle(request) as Promise<NextResponse>;
}

export default middleware;
