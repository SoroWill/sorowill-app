import { describe, it, expect, beforeEach } from 'vitest';
import {
  QUOTA_DEFINITIONS,
  buildQuotaExceededResponse,
  consumeQuota,
  getQuotaDefinition,
  getQuotaPlan,
  getQuotaStatus,
  releaseQuota,
  resetQuotaUsage,
} from '@/lib/quota';

describe('#1038 — app quota management', () => {
  beforeEach(() => {
    resetQuotaUsage();
  });

  it('defines quotas for every plan and resource', () => {
    for (const plan of ['free', 'pro', 'enterprise'] as const) {
      for (const resource of ['wills', 'guardians', 'apiRequests', 'storageMb'] as const) {
        const def = QUOTA_DEFINITIONS[plan][resource];
        expect(def.limit).toBeGreaterThan(0);
        expect(def.windowMs).toBeGreaterThan(0);
      }
    }
    expect(QUOTA_DEFINITIONS.pro.wills.limit).toBeGreaterThan(QUOTA_DEFINITIONS.free.wills.limit);
  });

  it('resolves the plan from an argument or env, falling back to free', () => {
    expect(getQuotaPlan('pro')).toBe('pro');
    expect(getQuotaPlan('unknown')).toBe('free');
    expect(getQuotaPlan()).toBe('free');
  });

  it('tracks usage and reports remaining quota', () => {
    const first = consumeQuota('wills', 'user-1', 1, 'free', 1_000);
    expect(first.allowed).toBe(true);
    expect(first.used).toBe(1);
    expect(first.remaining).toBe(QUOTA_DEFINITIONS.free.wills.limit - 1);

    const status = getQuotaStatus('wills', 'user-1', 'free', 1_000);
    expect(status.used).toBe(1);
    expect(status.allowed).toBe(true);
  });

  it('enforces the limit and does not consume when exceeded', () => {
    const limit = QUOTA_DEFINITIONS.free.wills.limit;
    for (let i = 0; i < limit; i += 1) {
      expect(consumeQuota('wills', 'user-2', 1, 'free', 1_000).allowed).toBe(true);
    }
    const denied = consumeQuota('wills', 'user-2', 1, 'free', 1_000);
    expect(denied.allowed).toBe(false);
    expect(denied.used).toBe(limit);
    expect(denied.remaining).toBe(0);
  });

  it('resets usage once the window expires', () => {
    const limit = QUOTA_DEFINITIONS.free.wills.limit;
    const windowMs = QUOTA_DEFINITIONS.free.wills.windowMs;
    for (let i = 0; i < limit; i += 1) {
      consumeQuota('wills', 'user-3', 1, 'free', 1_000);
    }
    expect(consumeQuota('wills', 'user-3', 1, 'free', 1_000).allowed).toBe(false);
    const after = consumeQuota('wills', 'user-3', 1, 'free', 1_000 + windowMs + 1);
    expect(after.allowed).toBe(true);
    expect(after.used).toBe(1);
  });

  it('releases consumed units', () => {
    consumeQuota('guardians', 'user-4', 2, 'free', 1_000);
    releaseQuota('guardians', 'user-4', 1, 'free');
    expect(getQuotaStatus('guardians', 'user-4', 'free', 1_000).used).toBe(1);
  });

  it('builds a 429 response with Retry-After', async () => {
    const status = consumeQuota('apiRequests', 'user-5', 1, 'free', 1_000);
    const response = buildQuotaExceededResponse(status);
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBeTruthy();
    const body = await response.json();
    expect(body.resource).toBe('apiRequests');
  });

  it('honours env overrides for quota definitions', () => {
    process.env.QUOTA_FREE_WILLS = '2';
    try {
      expect(getQuotaDefinition('wills', 'free').limit).toBe(2);
    } finally {
      delete process.env.QUOTA_FREE_WILLS;
    }
  });
});
