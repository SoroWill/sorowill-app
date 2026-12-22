/**
 * App quota management (#1038).
 *
 * Defines per-plan quotas for app resources, tracks usage in a fixed window,
 * and enforces limits. State is in-memory per server instance, mirroring the
 * rate limiter in `src/lib/rate-limit.ts`; it bounds a single instance and is
 * not a substitute for a shared store.
 *
 * Environment variables:
 *   QUOTA_DEFAULT_PLAN            (default: "free")
 *   QUOTA_<PLAN>_<RESOURCE>       (e.g. QUOTA_FREE_WILLS=5)
 *   QUOTA_<PLAN>_<RESOURCE>_WINDOW_MS
 */

export type QuotaPlan = 'free' | 'pro' | 'enterprise';

export type QuotaResource = 'wills' | 'guardians' | 'apiRequests' | 'storageMb';

export interface QuotaDefinition {
  /** Maximum units allowed per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export type QuotaDefinitions = Record<QuotaResource, QuotaDefinition>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Built-in quota definitions per plan. */
export const QUOTA_DEFINITIONS: Record<QuotaPlan, QuotaDefinitions> = {
  free: {
    wills: { limit: 5, windowMs: DAY_MS },
    guardians: { limit: 10, windowMs: DAY_MS },
    apiRequests: { limit: 1_000, windowMs: DAY_MS },
    storageMb: { limit: 50, windowMs: DAY_MS },
  },
  pro: {
    wills: { limit: 50, windowMs: DAY_MS },
    guardians: { limit: 100, windowMs: DAY_MS },
    apiRequests: { limit: 50_000, windowMs: DAY_MS },
    storageMb: { limit: 1_000, windowMs: DAY_MS },
  },
  enterprise: {
    wills: { limit: 1_000, windowMs: DAY_MS },
    guardians: { limit: 5_000, windowMs: DAY_MS },
    apiRequests: { limit: 1_000_000, windowMs: DAY_MS },
    storageMb: { limit: 50_000, windowMs: DAY_MS },
  },
};

export const DEFAULT_QUOTA_PLAN: QuotaPlan = 'free';

function parsePositiveInt(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.floor(parsed);
}

function envKey(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Resolve the active plan, honouring `QUOTA_DEFAULT_PLAN`. */
export function getQuotaPlan(plan?: string): QuotaPlan {
  const candidate = (plan ?? process.env.QUOTA_DEFAULT_PLAN ?? DEFAULT_QUOTA_PLAN).toLowerCase();
  if (candidate === 'free' || candidate === 'pro' || candidate === 'enterprise') {
    return candidate;
  }
  return DEFAULT_QUOTA_PLAN;
}

/**
 * Resolve the quota definition for a plan and resource. Resolution order, first
 * defined value wins: env override, built-in plan definition.
 */
export function getQuotaDefinition(
  resource: QuotaResource,
  plan: QuotaPlan = getQuotaPlan(),
): QuotaDefinition {
  const base = QUOTA_DEFINITIONS[plan][resource];
  const key = `QUOTA_${envKey(plan)}_${envKey(resource)}`;
  const limit = parsePositiveInt(process.env[key]) ?? base.limit;
  const windowMs = parsePositiveInt(process.env[`${key}_WINDOW_MS`]) ?? base.windowMs;
  return { limit, windowMs };
}

interface UsageWindow {
  used: number;
  resetAt: number;
}

const usage = new Map<string, UsageWindow>();

function usageKey(plan: QuotaPlan, resource: QuotaResource, subject: string): string {
  return `${plan}|${resource}|${subject}`;
}

export interface QuotaStatus {
  allowed: boolean;
  plan: QuotaPlan;
  resource: QuotaResource;
  limit: number;
  used: number;
  remaining: number;
  /** Milliseconds until the current window resets. */
  resetMs: number;
  /** Seconds until the window resets, for a `Retry-After` header. */
  retryAfterSeconds: number;
}

/**
 * Read current usage without consuming quota.
 */
export function getQuotaStatus(
  resource: QuotaResource,
  subject: string,
  plan: QuotaPlan = getQuotaPlan(),
  now: number = Date.now(),
): QuotaStatus {
  const { limit, windowMs } = getQuotaDefinition(resource, plan);
  const key = usageKey(plan, resource, subject);
  const entry = usage.get(key);
  const active = entry && entry.resetAt > now ? entry : undefined;
  const used = active?.used ?? 0;
  const resetMs = active ? Math.max(0, active.resetAt - now) : windowMs;
  return {
    allowed: used < limit,
    plan,
    resource,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    resetMs,
    retryAfterSeconds: Math.max(0, Math.ceil(resetMs / 1000)),
  };
}

/**
 * Consume `amount` units of a resource for a subject, enforcing the plan limit.
 * When the request would exceed the limit, usage is not incremented and
 * `allowed` is false.
 */
export function consumeQuota(
  resource: QuotaResource,
  subject: string,
  amount = 1,
  plan: QuotaPlan = getQuotaPlan(),
  now: number = Date.now(),
): QuotaStatus {
  const { limit, windowMs } = getQuotaDefinition(resource, plan);
  const key = usageKey(plan, resource, subject);
  let entry = usage.get(key);
  if (!entry || entry.resetAt <= now) {
    for (const [candidate, window] of usage) {
      if (window.resetAt <= now) usage.delete(candidate);
    }
    entry = { used: 0, resetAt: now + windowMs };
    usage.set(key, entry);
  }

  const requested = Math.max(0, Math.floor(amount));
  const allowed = entry.used + requested <= limit;
  if (allowed) entry.used += requested;

  const resetMs = Math.max(0, entry.resetAt - now);
  return {
    allowed,
    plan,
    resource,
    limit,
    used: entry.used,
    remaining: Math.max(0, limit - entry.used),
    resetMs,
    retryAfterSeconds: Math.max(0, Math.ceil(resetMs / 1000)),
  };
}

/** Release previously consumed units (e.g. when a resource is deleted). */
export function releaseQuota(
  resource: QuotaResource,
  subject: string,
  amount = 1,
  plan: QuotaPlan = getQuotaPlan(),
): void {
  const key = usageKey(plan, resource, subject);
  const entry = usage.get(key);
  if (!entry) return;
  entry.used = Math.max(0, entry.used - Math.max(0, Math.floor(amount)));
}

/** Builds a 429 response carrying a `Retry-After` header from a quota status. */
export function buildQuotaExceededResponse(
  status: QuotaStatus,
  message = 'Quota exceeded. Please try again later.',
): Response {
  const retryAfter = Math.max(1, Math.ceil(status.retryAfterSeconds));
  return new Response(
    JSON.stringify({
      error: message,
      resource: status.resource,
      limit: status.limit,
      used: status.used,
      retryAfterSeconds: retryAfter,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfter),
      },
    },
  );
}

/** Clears all tracked usage. Used by tests. */
export function resetQuotaUsage(): void {
  usage.clear();
}
