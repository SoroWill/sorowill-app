import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Replay-attack protection for signed API requests (#1035).
 *
 * A signed request carries three headers:
 *   - `x-sorowill-timestamp` — epoch milliseconds when the request was signed
 *   - `x-sorowill-nonce`     — a unique value per request (8–128 chars)
 *   - `x-sorowill-signature` — hex HMAC-SHA256 over the canonical string below
 *
 * The canonical string is `METHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256(BODY)`, so a
 * signature cannot be moved to another route, method, timestamp or body.
 *
 * A request is accepted only when the timestamp is inside the allowed window
 * (default ±5 minutes), the signature matches, and the nonce has not been seen
 * before. Nonces are remembered for the length of the window, so a captured
 * request cannot be replayed while its timestamp is still acceptable.
 */

export const TIMESTAMP_HEADER = 'x-sorowill-timestamp';
export const NONCE_HEADER = 'x-sorowill-nonce';
export const SIGNATURE_HEADER = 'x-sorowill-signature';

/** How far a request timestamp may be from the server clock. */
export const DEFAULT_TIMESTAMP_WINDOW_MS = 5 * 60 * 1000;

const NONCE_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;
const SIGNATURE_REGEX = /^[0-9a-f]{64}$/;

export interface ReplayProtectionOptions {
  /** Shared secret used to sign requests. */
  secret: string;
  /** Allowed clock skew in milliseconds (default 5 minutes). */
  windowMs?: number;
  /** Clock override, for tests. */
  nowMs?: number;
}

export type ReplayCheckResult =
  | { ok: true; nonce: string; timestamp: number }
  | { ok: false; reason: 'missing_headers' | 'invalid_timestamp' | 'timestamp_out_of_window' | 'invalid_nonce' | 'invalid_signature' | 'replayed_nonce' };

interface NonceEntry {
  expiresAtMs: number;
}

const seenNonces = new Map<string, NonceEntry>();

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

/** The canonical string a signature is computed over. */
export function buildCanonicalRequest(
  method: string,
  path: string,
  timestamp: string,
  nonce: string,
  body: string,
): string {
  const bodyHash = createHash('sha256').update(body).digest('hex');
  return [method.toUpperCase(), path, timestamp, nonce, bodyHash].join('\n');
}

/** Signs a request with the shared secret; used by clients and tests. */
export function signRequest(
  secret: string,
  method: string,
  path: string,
  timestamp: string,
  nonce: string,
  body = '',
): string {
  return createHmac('sha256', secret)
    .update(buildCanonicalRequest(method, path, timestamp, nonce, body))
    .digest('hex');
}

function pruneExpired(nowMs: number): void {
  for (const [nonce, entry] of seenNonces) {
    if (entry.expiresAtMs <= nowMs) seenNonces.delete(nonce);
  }
}

/**
 * Checks a request's timestamp, signature and nonce. A nonce is only recorded
 * once the signature has been verified, so an attacker cannot burn a victim's
 * nonce with an unsigned request.
 */
export function verifyReplayProtection(
  request: Request,
  body: string,
  options: ReplayProtectionOptions,
): ReplayCheckResult {
  const timestampRaw = request.headers.get(TIMESTAMP_HEADER);
  const nonce = request.headers.get(NONCE_HEADER);
  const signature = request.headers.get(SIGNATURE_HEADER);
  if (!timestampRaw || !nonce || !signature) return { ok: false, reason: 'missing_headers' };

  if (!/^\d{1,16}$/.test(timestampRaw)) return { ok: false, reason: 'invalid_timestamp' };
  const timestamp = Number(timestampRaw);
  const nowMs = options.nowMs ?? Date.now();
  const windowMs = options.windowMs ?? DEFAULT_TIMESTAMP_WINDOW_MS;
  if (Math.abs(nowMs - timestamp) > windowMs) {
    return { ok: false, reason: 'timestamp_out_of_window' };
  }

  if (!NONCE_REGEX.test(nonce)) return { ok: false, reason: 'invalid_nonce' };
  if (!SIGNATURE_REGEX.test(signature)) return { ok: false, reason: 'invalid_signature' };

  const url = new URL(request.url);
  const expected = signRequest(
    options.secret,
    request.method,
    url.pathname,
    timestampRaw,
    nonce,
    body,
  );
  if (!safeEqual(expected, signature)) return { ok: false, reason: 'invalid_signature' };

  pruneExpired(nowMs);
  if (seenNonces.has(nonce)) return { ok: false, reason: 'replayed_nonce' };
  seenNonces.set(nonce, { expiresAtMs: timestamp + windowMs });

  return { ok: true, nonce, timestamp };
}

/** Clears remembered nonces. Used by tests. */
export function resetReplayProtection(): void {
  seenNonces.clear();
}
