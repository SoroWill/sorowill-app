/**
 * Generic memoization helper with TTL and explicit cache invalidation.
 *
 * Used to avoid repeating expensive work (RPC round-trips, hashing, parsing)
 * for identical inputs. Entries are kept in an in-memory Map keyed by a
 * caller-supplied key function, and expire after `ttlMs` milliseconds.
 *
 * In-flight promises are cached too, so concurrent callers with the same key
 * share a single execution instead of racing. Rejected promises are evicted
 * immediately so a transient failure is never cached.
 */

export interface MemoizeOptions<Args extends unknown[]> {
  /** Entry lifetime in milliseconds. `0` disables expiry (cache until invalidated). */
  ttlMs?: number;
  /** Builds the cache key for a call. Defaults to `JSON.stringify(args)`. */
  key?: (...args: Args) => string;
  /** Clock injection point, primarily for tests. */
  now?: () => number;
}

export interface Memoized<Args extends unknown[], Result> {
  (...args: Args): Result;
  /** Drops the entry for `args`, or every entry when called with no arguments. */
  invalidate(...args: Args): void;
  /** Drops every cached entry. */
  clear(): void;
  /** Number of live (non-expired) entries. */
  size(): number;
}

interface Entry<Result> {
  value: Result;
  expiresAt: number;
}

const DEFAULT_KEY = (...args: unknown[]): string => JSON.stringify(args);

export function memoize<Args extends unknown[], Result>(
  fn: (...args: Args) => Result,
  options: MemoizeOptions<Args> = {},
): Memoized<Args, Result> {
  const ttlMs = options.ttlMs ?? 0;
  const keyOf = options.key ?? (DEFAULT_KEY as (...args: Args) => string);
  const now = options.now ?? Date.now;
  const cache = new Map<string, Entry<Result>>();

  const isExpired = (entry: Entry<Result>): boolean =>
    ttlMs > 0 && now() >= entry.expiresAt;

  const memoized = ((...args: Args): Result => {
    const key = keyOf(...args);
    const existing = cache.get(key);
    if (existing !== undefined) {
      if (!isExpired(existing)) {
        return existing.value;
      }
      cache.delete(key);
    }

    const value = fn(...args);
    const entry: Entry<Result> = {
      value,
      expiresAt: ttlMs > 0 ? now() + ttlMs : Number.POSITIVE_INFINITY,
    };
    cache.set(key, entry);

    // Never cache a rejected promise: evict as soon as it settles as rejected.
    if (value instanceof Promise) {
      value.catch(() => {
        if (cache.get(key) === entry) {
          cache.delete(key);
        }
      });
    }

    return value;
  }) as Memoized<Args, Result>;

  memoized.invalidate = (...args: Args): void => {
    if (args.length === 0) {
      cache.clear();
      return;
    }
    cache.delete(keyOf(...args));
  };

  memoized.clear = (): void => {
    cache.clear();
  };

  memoized.size = (): number => {
    let count = 0;
    for (const entry of cache.values()) {
      if (!isExpired(entry)) count += 1;
    }
    return count;
  };

  return memoized;
}
