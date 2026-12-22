/**
 * App-wide caching strategy (#1042).
 *
 * A single, dependency-free cache used by app data fetchers. It provides:
 *   - named cache policies (TTL, max entries, stale-while-revalidate window),
 *   - invalidation by key, by tag and by policy,
 *   - hit/miss/eviction counters so hit rate can be tracked and reported.
 *
 * The store is in-memory only and lives for the page/process session; nothing
 * is persisted, so a reload always starts from the source of truth.
 */

export interface CachePolicy {
  /** How long an entry is served without revalidating. */
  ttlMs: number;
  /** How long past `ttlMs` a stale entry may still be served while revalidating. */
  staleWhileRevalidateMs: number;
  /** Maximum number of entries kept for this policy; oldest entries are evicted first. */
  maxEntries: number;
}

export const CACHE_POLICIES = {
  /** Dashboard will lists: short TTL, small stale window. */
  wills: { ttlMs: 60_000, staleWhileRevalidateMs: 30_000, maxEntries: 50 },
  /** Search results: very short TTL, tag-invalidated. */
  search: { ttlMs: 30_000, staleWhileRevalidateMs: 0, maxEntries: 100 },
  /** Token decimals / registry lookups: long TTL, rarely changes. */
  tokenMetadata: { ttlMs: 10 * 60_000, staleWhileRevalidateMs: 5 * 60_000, maxEntries: 200 },
  /** Federated stellar.toml lookups. */
  federation: { ttlMs: 5 * 60_000, staleWhileRevalidateMs: 0, maxEntries: 100 },
} as const satisfies Record<string, CachePolicy>;

export type CachePolicyName = keyof typeof CACHE_POLICIES;

export interface CacheStats {
  hits: number;
  misses: number;
  staleHits: number;
  sets: number;
  evictions: number;
  invalidations: number;
  /** hits / (hits + misses), 0 when nothing has been looked up yet. */
  hitRate: number;
  size: number;
}

interface CacheEntry<T> {
  value: T;
  storedAt: number;
  expiresAt: number;
  staleUntil: number;
  tags: string[];
}

export interface CacheLookup<T> {
  value: T;
  /** True when the entry is past its TTL and is being served stale. */
  stale: boolean;
}

export class AppCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private hits = 0;
  private misses = 0;
  private staleHits = 0;
  private sets = 0;
  private evictions = 0;
  private invalidations = 0;

  constructor(private readonly policy: CachePolicy = CACHE_POLICIES.wills) {}

  /** Reads a fresh or stale-while-revalidate entry. Expired entries are dropped. */
  get<T>(key: string, now: number = Date.now()): CacheLookup<T> | undefined {
    const entry = this.store.get(key) as CacheEntry<T> | undefined;
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (now < entry.expiresAt) {
      this.hits += 1;
      return { value: entry.value, stale: false };
    }
    if (now < entry.staleUntil) {
      this.staleHits += 1;
      return { value: entry.value, stale: true };
    }
    this.store.delete(key);
    this.misses += 1;
    return undefined;
  }

  /** Stores a value under `key`, evicting the oldest entry when the policy is full. */
  set<T>(key: string, value: T, tags: string[] = [], now: number = Date.now()): void {
    if (this.store.has(key)) this.store.delete(key);
    while (this.store.size >= this.policy.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
      this.evictions += 1;
    }
    this.store.set(key, {
      value,
      storedAt: now,
      expiresAt: now + this.policy.ttlMs,
      staleUntil: now + this.policy.ttlMs + this.policy.staleWhileRevalidateMs,
      tags,
    });
    this.sets += 1;
  }

  /** Returns the cached value, or computes and caches it on a miss. */
  async getOrSet<T>(
    key: string,
    compute: () => Promise<T> | T,
    tags: string[] = [],
    now: number = Date.now(),
  ): Promise<T> {
    const found = this.get<T>(key, now);
    if (found) return found.value;
    const value = await compute();
    this.set(key, value, tags, now);
    return value;
  }

  /** Drops one key. Returns true when an entry was removed. */
  invalidateKey(key: string): boolean {
    const removed = this.store.delete(key);
    if (removed) this.invalidations += 1;
    return removed;
  }

  /** Drops every entry carrying `tag`. Returns the number removed. */
  invalidateByTag(tag: string): number {
    let removed = 0;
    for (const [key, entry] of this.store) {
      if (entry.tags.includes(tag)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    this.invalidations += removed;
    return removed;
  }

  /** Drops every entry. */
  clear(): void {
    this.invalidations += this.store.size;
    this.store.clear();
  }

  /** Current hit-rate counters. */
  stats(): CacheStats {
    const lookups = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      staleHits: this.staleHits,
      sets: this.sets,
      evictions: this.evictions,
      invalidations: this.invalidations,
      hitRate: lookups === 0 ? 0 : this.hits / lookups,
      size: this.store.size,
    };
  }

  /** Resets counters without dropping cached entries. */
  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.staleHits = 0;
    this.sets = 0;
    this.evictions = 0;
    this.invalidations = 0;
  }
}

const caches = new Map<CachePolicyName, AppCache>();

/** Returns the shared cache for a named policy, creating it on first use. */
export function getAppCache(name: CachePolicyName): AppCache {
  let cache = caches.get(name);
  if (!cache) {
    cache = new AppCache(CACHE_POLICIES[name]);
    caches.set(name, cache);
  }
  return cache;
}

/** Hit-rate stats for every named cache, keyed by policy name. */
export function getAppCacheStats(): Record<CachePolicyName, CacheStats> {
  const out = {} as Record<CachePolicyName, CacheStats>;
  for (const name of Object.keys(CACHE_POLICIES) as CachePolicyName[]) {
    out[name] = getAppCache(name).stats();
  }
  return out;
}

/** Clears every named cache and its counters. Used on network switch and in tests. */
export function clearAllAppCaches(): void {
  for (const cache of caches.values()) {
    cache.clear();
    cache.resetStats();
  }
}
