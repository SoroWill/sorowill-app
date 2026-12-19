interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
  tags: string[];
}

export class SearchResultCache<T> {
  private store = new Map<string, CacheEntry<T>>();

  set(key: string, value: T, ttlMs = 60_000, tags: string[] = [], nowMs = Date.now()): void {
    this.store.set(key, {
      value,
      expiresAtMs: nowMs + ttlMs,
      tags,
    });
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (nowMs >= entry.expiresAtMs) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  invalidateKey(key: string): boolean {
    return this.store.delete(key);
  }

  invalidateByTag(tag: string): number {
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.tags.includes(tag)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }
}
