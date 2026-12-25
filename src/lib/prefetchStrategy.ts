/**
 * Prefetch strategy helpers (#938).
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

/**
 * Server-side counterpart of `detectBandwidth`: reads the Client Hints
 * headers a browser sends on `Accept-CH: Save-Data, Downlink, ECT` (`ect` is
 * the hint form of `navigator.connection.effectiveType`) so a server
 * component can gate `<Link prefetch>` without any client-side JS.
 */
export function detectConnectionQuality(headers?: {
  get(name: string): string | null;
}): ReturnType<typeof detectBandwidth> {
  if (!headers) return detectBandwidth(undefined);
  const downlinkHeader = headers.get('downlink');
  return detectBandwidth({
    saveData: headers.get('save-data') === 'on',
    effectiveType: headers.get('ect') ?? undefined,
    downlink: downlinkHeader ? Number(downlinkHeader) : undefined,
  });
}

/** Whether a route should be eagerly prefetched for the given connection quality. */
export function shouldPrefetch(quality: ReturnType<typeof detectBandwidth>): boolean {
  return !quality.saveData && quality.tier !== 'slow';
}
