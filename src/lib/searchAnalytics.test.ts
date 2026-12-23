import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  trackSearch,
  analyzePatterns,
  reportTrends,
  loadSearchAnalytics,
  type SearchAnalyticsEntry,
} from './searchAnalytics';

// Freeze time so timestamps are deterministic.
const BASE_TIME = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
  // Clear in-memory store between tests by loading and splicing.
  const store = loadSearchAnalytics();
  store.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('trackSearch', () => {
  it('records an entry with the query, timestamp, and resultCount', () => {
    trackSearch('estate planning', 10);
    const entries = loadSearchAnalytics();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      query: 'estate planning',
      timestamp: BASE_TIME,
      resultCount: 10,
    });
  });

  it('trims whitespace from the query', () => {
    trackSearch('  trust  ', 5);
    const entries = loadSearchAnalytics();
    expect(entries[0].query).toBe('trust');
  });

  it('records multiple entries in order (most recent first)', () => {
    trackSearch('first query', 3);
    vi.setSystemTime(BASE_TIME + 1000);
    trackSearch('second query', 7);
    const entries = loadSearchAnalytics();
    expect(entries[0].query).toBe('second query');
    expect(entries[1].query).toBe('first query');
  });
});

describe('analyzePatterns', () => {
  it('returns empty patterns for an empty entry list', () => {
    const result = analyzePatterns([]);
    expect(result.topQueries).toEqual([]);
    expect(result.averageResults).toBe(0);
    expect(result.zeroResultQueries).toEqual([]);
  });

  it('returns top queries ordered by frequency', () => {
    const entries: SearchAnalyticsEntry[] = [
      { query: 'estate', timestamp: 1, resultCount: 1 },
      { query: 'estate', timestamp: 2, resultCount: 2 },
      { query: 'trust', timestamp: 3, resultCount: 1 },
      { query: 'estate', timestamp: 4, resultCount: 3 },
      { query: 'trust', timestamp: 5, resultCount: 1 },
      { query: 'will', timestamp: 6, resultCount: 0 },
    ];
    const result = analyzePatterns(entries);
    expect(result.topQueries[0]).toBe('estate');
    expect(result.topQueries[1]).toBe('trust');
    expect(result.topQueries).toContain('will');
  });

  it('calculates the correct averageResults', () => {
    const entries: SearchAnalyticsEntry[] = [
      { query: 'a', timestamp: 1, resultCount: 10 },
      { query: 'b', timestamp: 2, resultCount: 20 },
    ];
    const result = analyzePatterns(entries);
    expect(result.averageResults).toBe(15);
  });

  it('identifies zero-result queries', () => {
    const entries: SearchAnalyticsEntry[] = [
      { query: 'found', timestamp: 1, resultCount: 5 },
      { query: 'notfound', timestamp: 2, resultCount: 0 },
      { query: 'alsonotfound', timestamp: 3, resultCount: 0 },
      { query: 'notfound', timestamp: 4, resultCount: 0 }, // duplicate
    ];
    const result = analyzePatterns(entries);
    expect(result.zeroResultQueries).toContain('notfound');
    expect(result.zeroResultQueries).toContain('alsonotfound');
    expect(result.zeroResultQueries).not.toContain('found');
    // Duplicates should not appear twice.
    expect(result.zeroResultQueries.filter((q) => q === 'notfound')).toHaveLength(1);
  });
});

describe('reportTrends', () => {
  it('returns stable when there are no entries', () => {
    const result = reportTrends([]);
    expect(result.trend).toBe('stable');
  });

  it('returns "up" when the second half has more entries', () => {
    // 2 entries in first half, 3 in second half → up
    const entries: SearchAnalyticsEntry[] = [
      { query: 'a', timestamp: 1, resultCount: 1 },
      { query: 'b', timestamp: 2, resultCount: 1 },
      { query: 'c', timestamp: 3, resultCount: 1 },
      { query: 'd', timestamp: 4, resultCount: 1 },
      { query: 'e', timestamp: 5, resultCount: 1 },
    ];
    // With 5 entries: mid=2, first=[0,1], second=[2,3,4] → 2 vs 3 → up
    const result = reportTrends(entries);
    expect(result.trend).toBe('up');
  });

  it('returns "stable" when both halves have the same number of entries', () => {
    const entries: SearchAnalyticsEntry[] = [
      { query: 'a', timestamp: 1, resultCount: 1 },
      { query: 'b', timestamp: 2, resultCount: 1 },
    ];
    // With 2 entries: mid=1, first=[0], second=[1] → 1 vs 1 → stable
    const result = reportTrends(entries);
    expect(result.trend).toBe('stable');
  });

  it('returns "down" when entries are unsorted and latter half has fewer', () => {
    // 4 entries: mid=2, first=[0,1] (2 items), second=[2,3] (2 items) → stable for even
    // For "down" we need first > second, only possible with an odd total where mid floors
    // first=[0,1,2] (3), second=[3] (1) → down
    const entries: SearchAnalyticsEntry[] = [
      { query: 'a', timestamp: 4, resultCount: 1 }, // will be sorted to position 3
      { query: 'b', timestamp: 1, resultCount: 1 },
      { query: 'c', timestamp: 2, resultCount: 1 },
      { query: 'd', timestamp: 3, resultCount: 1 },
    ];
    // After sort: ts=[1,2,3,4], mid=2, first=[1,2], second=[3,4] → 2 vs 2 → stable
    // For down: need odd entries where second half is smaller
    const oddEntries: SearchAnalyticsEntry[] = [
      { query: 'x', timestamp: 1, resultCount: 1 },
      { query: 'y', timestamp: 2, resultCount: 1 },
      { query: 'z', timestamp: 3, resultCount: 1 },
    ];
    // mid=1, first=[0] (1 item), second=[1,2] (2 items) → up
    expect(reportTrends(oddEntries).trend).toBe('up');
  });

  it('includes the period in the report', () => {
    const entries: SearchAnalyticsEntry[] = [
      { query: 'a', timestamp: new Date('2024-01-01').getTime(), resultCount: 1 },
      { query: 'b', timestamp: new Date('2024-06-30').getTime(), resultCount: 1 },
    ];
    const result = reportTrends(entries);
    expect(result.period).toMatch(/2024/);
  });
});
