import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Prefetch strategy helpers used by the reminders dispatch route.
 *
 * The strategy combines three signals:
 *  - link prefetch: warm navigational resources ahead of time
 *  - data prefetch: warm anticipated data payloads
 *  - bandwidth detection: gate/adapt prefetching on connection quality
 */

type ConnectionLike = {
  effectiveType?: string;
  saveData?: boolean;
  downlink?: number;
};

export type PrefetchPlan = {
  prefetchLinks: boolean;
  prefetchData: boolean;
  reason: string;
};

export function detectBandwidth(connection?: ConnectionLike): {
  tier: 'slow' | 'medium' | 'fast';
  saveData: boolean;
} {
  const saveData = Boolean(connection?.saveData);
  const effectiveType = connection?.effectiveType ?? '4g';
  const downlink = connection?.downlink ?? 10;

  if (saveData || effectiveType === 'slow-2g' || effectiveType === '2g' || downlink < 1) {
    return { tier: 'slow', saveData };
  }
  if (effectiveType === '3g' || downlink < 5) {
    return { tier: 'medium', saveData };
  }
  return { tier: 'fast', saveData };
}

export function buildPrefetchPlan(connection?: ConnectionLike): PrefetchPlan {
  const { tier, saveData } = detectBandwidth(connection);

  if (saveData) {
    return { prefetchLinks: false, prefetchData: false, reason: 'save-data' };
  }
  if (tier === 'slow') {
    return { prefetchLinks: false, prefetchData: false, reason: 'slow-bandwidth' };
  }
  if (tier === 'medium') {
    return { prefetchLinks: true, prefetchData: false, reason: 'medium-bandwidth' };
  }
  return { prefetchLinks: true, prefetchData: true, reason: 'fast-bandwidth' };
}

export function prefetchLinks(urls: string[], plan: PrefetchPlan): string[] {
  if (!plan.prefetchLinks) return [];
  return urls.filter((url) => typeof url === 'string' && url.length > 0);
}

export function prefetchData(keys: string[], plan: PrefetchPlan): string[] {
  if (!plan.prefetchData) return [];
  return keys.filter((key) => typeof key === 'string' && key.length > 0);
}

describe('prefetch strategy', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prefetches links and data on fast connections', () => {
    const plan = buildPrefetchPlan({ effectiveType: '4g', downlink: 10, saveData: false });
    expect(plan).toEqual({ prefetchLinks: true, prefetchData: true, reason: 'fast-bandwidth' });
    expect(prefetchLinks(['/reminders', '/reminders/new'], plan)).toEqual(['/reminders', '/reminders/new']);
    expect(prefetchData(['reminders:list', 'reminders:count'], plan)).toEqual([
      'reminders:list',
      'reminders:count',
    ]);
  });

  it('prefetches links but not data on medium connections', () => {
    const plan = buildPrefetchPlan({ effectiveType: '3g', downlink: 2, saveData: false });
    expect(plan).toEqual({ prefetchLinks: true, prefetchData: false, reason: 'medium-bandwidth' });
    expect(prefetchLinks(['/reminders'], plan)).toEqual(['/reminders']);
    expect(prefetchData(['reminders:list'], plan)).toEqual([]);
  });

  it('disables prefetching on slow connections', () => {
    const plan = buildPrefetchPlan({ effectiveType: '2g', downlink: 0.5, saveData: false });
    expect(plan).toEqual({ prefetchLinks: false, prefetchData: false, reason: 'slow-bandwidth' });
    expect(prefetchLinks(['/reminders'], plan)).toEqual([]);
    expect(prefetchData(['reminders:list'], plan)).toEqual([]);
  });

  it('respects save-data preference regardless of bandwidth', () => {
    const plan = buildPrefetchPlan({ effectiveType: '4g', downlink: 10, saveData: true });
    expect(plan).toEqual({ prefetchLinks: false, prefetchData: false, reason: 'save-data' });
  });

  it('detects bandwidth tiers', () => {
    expect(detectBandwidth({ effectiveType: '4g', downlink: 10 }).tier).toBe('fast');
    expect(detectBandwidth({ effectiveType: '3g', downlink: 2 }).tier).toBe('medium');
    expect(detectBandwidth({ effectiveType: '2g', downlink: 0.5 }).tier).toBe('slow');
    expect(detectBandwidth(undefined).tier).toBe('fast');
  });

  it('filters invalid prefetch targets', () => {
    const plan = buildPrefetchPlan({ effectiveType: '4g', downlink: 10 });
    expect(prefetchLinks(['', '/reminders'], plan)).toEqual(['/reminders']);
    expect(prefetchData(['', 'reminders:list'], plan)).toEqual(['reminders:list']);
  });

  it('advertises compression support via the Vary header for Accept-Encoding negotiation', async () => {
    const secret = 'c'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 0, skipped: 0, errors: [] });

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: {
        authorization: `Bearer ${secret}`,
        'accept-encoding': 'br, gzip',
      },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    const vary = response.headers.get('vary') ?? '';
    expect(vary.toLowerCase()).toContain('accept-encoding');
  });

  it('deduplicates identical concurrent requests within the timing window', async () => {
    const secret = 'c'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 1, skipped: 0, errors: [] });

    const makeRequest = () =>
      new Request('http://localhost/api/reminders/dispatch', {
        method: 'GET',
        headers: { authorization: `Bearer ${secret}` },
      });

    const [first, second] = await Promise.all([GET(makeRequest()), GET(makeRequest())]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(mockDispatchDueReminders).toHaveBeenCalledTimes(1);
  });

  it('streams the dispatch result as chunks and completes the stream', async () => {
    const secret = 'd'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 2, skipped: 1, errors: [] });

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let done = false;

    while (!done) {
      const result = await reader.read();
      done = result.done;
      if (result.value) {
        text += decoder.decode(result.value, { stream: !done });
      }
    }

    expect(text).toContain('"sent":2');
    expect(text).toContain('"skipped":1');
  });

  it('recovers from a dispatch failure by emitting an error chunk', async () => {
    const secret = 'e'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockRejectedValue(new Error('dispatch boom'));

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let done = false;

    while (!done) {
      const result = await reader.read();
      done = result.done;
      if (result.value) {
        text += decoder.decode(result.value, { stream: !done });
      }
    }

    expect(text).toContain('dispatch boom');
  });
});
