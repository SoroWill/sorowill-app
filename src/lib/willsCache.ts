import type { Will } from '@sorowill/sdk';

/** How long cached dashboard data is treated as fresh and served without a refetch. */
export const WILLS_CACHE_TTL_MS = 60_000;

export interface CachedWills {
  owned: Will[];
  inheriting: Will[];
  guardian: Will[];
  /** True when the guardian scan hit errors, so the list may be incomplete. */
  guardianHasErrors: boolean;
  /** `Date.now()` when the data was fetched. */
  fetchedAt: number;
}

// In-memory only: the cache lives for the page session and is never persisted,
// so a reload always starts from the chain.
const cache = new Map<string, CachedWills>();

/**
 * Secondary indexes over the cached wills, keyed by will id, so a single will
 * can be looked up without scanning every owner's lists (#1044).
 */
interface WillIndexEntry {
  owner: string;
  will: Will;
}

const willIndex = new Map<string, WillIndexEntry>();

/** Rebuilds the will-id index for one owner's cached entry. */
function indexOwner(owner: string, entry: CachedWills): void {
  for (const will of [...entry.owned, ...entry.inheriting, ...entry.guardian]) {
    if (will && typeof will.id === 'string') {
      willIndex.set(will.id, { owner, will });
    }
  }
}

/** Removes every will-id index entry that belongs to `owner`. */
function unindexOwner(owner: string): void {
  for (const [id, entry] of willIndex) {
    if (entry.owner === owner) willIndex.delete(id);
  }
}

/** Returns the cached entry for `owner` (fresh or stale), if any. */
export function getCachedWills(owner: string): CachedWills | undefined {
  return cache.get(owner);
}

/** Looks up a single cached will by id in O(1) via the will-id index. */
export function getCachedWillById(willId: string): Will | undefined {
  return willIndex.get(willId)?.will;
}

/** Returns the owner whose cached lists contain `willId`, if any. */
export function getCachedWillOwner(willId: string): string | undefined {
  return willIndex.get(willId)?.owner;
}

/** Number of indexed wills; used by maintenance and tests. */
export function getWillIndexSize(): number {
  return willIndex.size;
}

/** True while `entry` is younger than `WILLS_CACHE_TTL_MS`. */
export function isWillsCacheFresh(entry: CachedWills, now: number = Date.now()): boolean {
  return now - entry.fetchedAt < WILLS_CACHE_TTL_MS;
}

export function setCachedWills(owner: string, entry: Omit<CachedWills, 'fetchedAt'>): CachedWills {
  const stored: CachedWills = { ...entry, fetchedAt: Date.now() };
  cache.set(owner, stored);
  unindexOwner(owner);
  indexOwner(owner, stored);
  return stored;
}

/** Drops the entry for `owner`, or every entry when no owner is given (e.g. a network switch). */
export function invalidateWillsCache(owner?: string): void {
  if (owner === undefined) {
    cache.clear();
    willIndex.clear();
  } else {
    cache.delete(owner);
    unindexOwner(owner);
  }
}

/**
 * Maintenance: drops stale entries (older than the TTL) and rebuilds the
 * will-id index so it never drifts from the cache. Returns the number of
 * entries evicted.
 */
export function pruneWillsCache(now: number = Date.now()): number {
  let evicted = 0;
  for (const [owner, entry] of cache) {
    if (!isWillsCacheFresh(entry, now)) {
      cache.delete(owner);
      evicted += 1;
    }
  }
  willIndex.clear();
  for (const [owner, entry] of cache) indexOwner(owner, entry);
  return evicted;
}
