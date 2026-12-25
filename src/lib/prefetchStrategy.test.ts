import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildPrefetchPlan, detectBandwidth, prefetchData, prefetchLinks } from './prefetchStrategy';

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
});
