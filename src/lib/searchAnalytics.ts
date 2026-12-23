export interface SearchAnalyticsEntry {
  query: string;
  timestamp: number;
  resultCount: number;
}

/** In-memory store for recorded searches. Reset between test runs by clearing the array. */
const analyticsStore: SearchAnalyticsEntry[] = [];

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

const STORAGE_KEY = 'search-analytics';
const MAX_ENTRIES = 500;

/**
 * Record a search event. Persists to localStorage when available; falls back
 * to the in-memory store otherwise (e.g. in server-side or test contexts).
 */
export function trackSearch(query: string, resultCount: number): void {
  const entry: SearchAnalyticsEntry = {
    query: query.trim(),
    timestamp: Date.now(),
    resultCount,
  };

  if (isBrowser()) {
    try {
      const existing = loadFromStorage();
      const next = [entry, ...existing].slice(0, MAX_ENTRIES);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return;
    } catch {
      // Fall through to in-memory store on storage failure.
    }
  }

  analyticsStore.unshift(entry);
  if (analyticsStore.length > MAX_ENTRIES) {
    analyticsStore.length = MAX_ENTRIES;
  }
}

/** Load all recorded entries from localStorage, or fall back to the in-memory store. */
export function loadSearchAnalytics(): SearchAnalyticsEntry[] {
  if (isBrowser()) {
    return loadFromStorage();
  }
  return [...analyticsStore];
}

function loadFromStorage(): SearchAnalyticsEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSearchAnalyticsEntry);
  } catch {
    return [];
  }
}

function isSearchAnalyticsEntry(value: unknown): value is SearchAnalyticsEntry {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).query === 'string' &&
    typeof (value as Record<string, unknown>).timestamp === 'number' &&
    typeof (value as Record<string, unknown>).resultCount === 'number'
  );
}

export interface SearchAnalyticsPatterns {
  topQueries: string[];
  averageResults: number;
  zeroResultQueries: string[];
}

/**
 * Analyze a list of analytics entries and return aggregated metrics.
 *
 * - `topQueries` — the five most-frequently searched queries (by count).
 * - `averageResults` — the mean result count across all entries.
 * - `zeroResultQueries` — unique queries that returned zero results at least
 *   once, in the order they first appeared.
 */
export function analyzePatterns(entries: SearchAnalyticsEntry[]): SearchAnalyticsPatterns {
  if (entries.length === 0) {
    return { topQueries: [], averageResults: 0, zeroResultQueries: [] };
  }

  const queryCounts = new Map<string, number>();
  for (const entry of entries) {
    queryCounts.set(entry.query, (queryCounts.get(entry.query) ?? 0) + 1);
  }

  const topQueries = [...queryCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([q]) => q);

  const totalResults = entries.reduce((sum, e) => sum + e.resultCount, 0);
  const averageResults = totalResults / entries.length;

  const zeroResultSet = new Set<string>();
  const zeroResultQueries: string[] = [];
  for (const entry of entries) {
    if (entry.resultCount === 0 && !zeroResultSet.has(entry.query)) {
      zeroResultSet.add(entry.query);
      zeroResultQueries.push(entry.query);
    }
  }

  return { topQueries, averageResults, zeroResultQueries };
}

export interface SearchTrendReport {
  trend: 'up' | 'down' | 'stable';
  period: string;
}

/**
 * Determine whether search volume trended up, down, or stayed stable by
 * comparing the first half and second half of the provided entries.
 *
 * "Up" means the latter half has more searches than the first half.
 * "Down" means the latter half has fewer. "Stable" means they are equal.
 */
export function reportTrends(entries: SearchAnalyticsEntry[]): SearchTrendReport {
  if (entries.length === 0) {
    return { trend: 'stable', period: 'no data' };
  }

  const sorted = [...entries].sort((a, b) => a.timestamp - b.timestamp);
  const mid = Math.floor(sorted.length / 2);
  const firstHalf = sorted.slice(0, mid);
  const secondHalf = sorted.slice(mid);

  const firstCount = firstHalf.length;
  const secondCount = secondHalf.length;

  let trend: 'up' | 'down' | 'stable';
  if (secondCount > firstCount) {
    trend = 'up';
  } else if (secondCount < firstCount) {
    trend = 'down';
  } else {
    trend = 'stable';
  }

  const start = new Date(sorted[0].timestamp).toISOString().slice(0, 10);
  const end = new Date(sorted[sorted.length - 1].timestamp).toISOString().slice(0, 10);
  const period = start === end ? start : `${start} to ${end}`;

  return { trend, period };
}
