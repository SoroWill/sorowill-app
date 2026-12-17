import { NextResponse } from 'next/server';

import { apiError } from '@/lib/errors';
import { checkWindowRateLimit } from '@/lib/rate-limit';
import { getBearerToken, verifyAccessToken } from '@/lib/oauth';
import { withCorrelationId } from '@/lib/correlation';

export const dynamic = 'force-dynamic';

/**
 * @openapi GET
 * {
 *   "summary": "Public API status",
 *   "description": "Health and version information for third-party integrations. Needs an OAuth access token from `/api/oauth/token` in the `Authorization: Bearer` header. Limited to 120 requests per minute per client.",
 *   "tags": [
 *     "Public API"
 *   ],
 *   "security": [
 *     {
 *       "oauth2": []
 *     }
 *   ],
 *   "responses": {
 *     "200": {
 *       "description": "The API is up.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "type": "object",
 *             "required": [
 *               "ok",
 *               "version",
 *               "serverTime"
 *             ],
 *             "properties": {
 *               "ok": {
 *                 "type": "boolean"
 *               },
 *               "version": {
 *                 "type": "string"
 *               },
 *               "serverTime": {
 *                 "type": "integer",
 *                 "format": "int64",
 *                 "description": "Epoch milliseconds."
 *               }
 *             }
 *           },
 *           "example": {
 *             "ok": true,
 *             "version": "0.1.0",
 *             "serverTime": 1767225600000
 *           }
 *         }
 *       }
 *     },
 *     "304": {
 *       "description": "Not modified. Returned when the request's `If-None-Match` matches the current ETag."
 *     },
 *     "401": {
 *       "description": "The access token is missing, invalid or expired.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "$ref": "#/components/schemas/Error"
 *           },
 *           "example": {
 *             "error": "invalid_token"
 *           }
 *         }
 *       }
 *     },
 *     "429": {
 *       "description": "Too many requests for this client.",
 *       "headers": {
 *         "Retry-After": {
 *           "schema": {
 *             "type": "integer"
 *           },
 *           "description": "Seconds until the next attempt is allowed."
 *         }
 *       },
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "$ref": "#/components/schemas/Error"
 *           },
 *           "example": {
 *             "error": "Too many requests"
 *           }
 *         }
 *       }
 *     }
 *   }
 * }
 */

const API_LIMIT = 120;
const API_WINDOW_MS = 60 * 1000; // 1 minute
const CACHE_CONTROL = 'private, max-age=0, must-revalidate';

function computeEtag(body: string): string {
  // FNV-1a 32-bit hash, sufficient for ETag validation of small JSON payloads.
  let hash = 0x811c9dc5;
  for (let i = 0; i < body.length; i += 1) {
    hash ^= body.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `"${(hash >>> 0).toString(16)}"`;
}

function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  const candidates = header.split(',').map((value) => value.trim());
  return candidates.some((value) => value === '*' || value === etag || value === `W/${etag}`);
}

async function handleGET(request: Request) {
  const token = getBearerToken(request);
  const payload = token ? verifyAccessToken(token) : null;
  if (!payload) {
    return NextResponse.json(
      { error: 'invalid_token' },
      { status: 401, headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } },
    );
  }

  const rate = checkWindowRateLimit(`public-api:${payload.clientId}`, API_LIMIT, API_WINDOW_MS);
  const headers = {
    'Cache-Control': CACHE_CONTROL,
    'X-RateLimit-Limit': String(rate.limit),
    'X-RateLimit-Remaining': String(rate.remaining),
  };
  if (!rate.allowed) {
    return apiError('rate_limited', 'Too many requests', {
      headers: { ...headers, 'Retry-After': String(rate.retryAfterSeconds) },
    });
  }

  const body = JSON.stringify({
    ok: true,
    version: process.env.npm_package_version ?? '0.0.0',
    serverTime: Date.now(),
  });
  const etag = computeEtag(body);
  const responseHeaders = { ...headers, ETag: etag };

  if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
    return new NextResponse(null, { status: 304, headers: responseHeaders });
  }

  return new NextResponse(body, {
    status: 200,
    headers: { ...responseHeaders, 'Content-Type': 'application/json' },
  });
}

export const GET = withCorrelationId(handleGET);
