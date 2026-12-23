/**
 * Distribution histograms for app metrics (#1052).
 *
 * Buckets are configurable (explicit edges or a uniform range) and samples are collected in a
 * bounded ring buffer so memory stays flat. `buildHistogram` turns the collected samples into
 * counts per bucket, which the admin dashboard renders as a bar chart.
 */

export interface HistogramBucket {
  /** Inclusive lower bound, or `null` for the underflow bucket. */
  min: number | null;
  /** Exclusive upper bound, or `null` for the overflow bucket. */
  max: number | null;
  count: number;
}

export interface Histogram {
  name: string;
  total: number;
  min: number | null;
  max: number | null;
  mean: number;
  buckets: HistogramBucket[];
}

export interface HistogramConfig {
  /** Ascending bucket edges; each edge starts a new bucket. */
  edges: number[];
  /** Maximum number of samples kept per histogram. */
  maxSamples?: number;
}

export const DEFAULT_HISTOGRAM_MAX_SAMPLES = 1000;

/** Builds ascending bucket edges for a uniform range. */
export function uniformEdges(min: number, max: number, bucketCount: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const count = Math.max(1, Math.floor(bucketCount));
  const step = (max - min) / count;
  const edges: number[] = [];
  for (let i = 0; i < count; i += 1) edges.push(min + step * i);
  return edges;
}

/** Validates and normalises a bucket configuration. */
export function normalizeHistogramConfig(config: HistogramConfig): Required<HistogramConfig> {
  const edges = [...new Set(config.edges.filter((edge) => Number.isFinite(edge)))].sort((a, b) => a - b);
  const maxSamples = Math.max(1, Math.floor(config.maxSamples ?? DEFAULT_HISTOGRAM_MAX_SAMPLES));
  return { edges, maxSamples };
}

/** Returns the bucket index for a value: 0 is underflow, `edges.length` is overflow. */
export function bucketIndexFor(value: number, edges: readonly number[]): number {
  let index = 0;
  while (index < edges.length && value >= edges[index]) index += 1;
  return index;
}

/** Counts samples into buckets described by `edges`. */
export function buildHistogram(
  name: string,
  samples: readonly number[],
  edges: readonly number[],
): Histogram {
  const buckets: HistogramBucket[] = [];
  for (let i = 0; i <= edges.length; i += 1) {
    buckets.push({
      min: i === 0 ? null : edges[i - 1],
      max: i === edges.length ? null : edges[i],
      count: 0,
    });
  }

  let total = 0;
  let sum = 0;
  let min: number | null = null;
  let max: number | null = null;

  for (const sample of samples) {
    if (!Number.isFinite(sample)) continue;
    buckets[bucketIndexFor(sample, edges)].count += 1;
    total += 1;
    sum += sample;
    min = min === null ? sample : Math.min(min, sample);
    max = max === null ? sample : Math.max(max, sample);
  }

  return { name, total, min, max, mean: total === 0 ? 0 : sum / total, buckets };
}

interface HistogramStore {
  edges: number[];
  maxSamples: number;
  samples: number[];
}

const stores = new Map<string, HistogramStore>();

/** Registers (or reconfigures) a histogram. Existing samples are kept when the edges are unchanged. */
export function configureHistogram(name: string, config: HistogramConfig): void {
  const normalized = normalizeHistogramConfig(config);
  const existing = stores.get(name);
  stores.set(name, {
    ...normalized,
    samples: existing && existing.edges.join(',') === normalized.edges.join(',') ? existing.samples : [],
  });
}

/** Records one sample for a histogram, creating it with default (single-bucket) config if needed. */
export function recordHistogramSample(name: string, value: number): void {
  if (!Number.isFinite(value)) return;
  let store = stores.get(name);
  if (!store) {
    store = { edges: [], maxSamples: DEFAULT_HISTOGRAM_MAX_SAMPLES, samples: [] };
    stores.set(name, store);
  }
  store.samples.push(value);
  if (store.samples.length > store.maxSamples) {
    store.samples.splice(0, store.samples.length - store.maxSamples);
  }
}

/** Returns the histogram for `name`, or `null` when nothing has been configured or recorded. */
export function getHistogram(name: string): Histogram | null {
  const store = stores.get(name);
  if (!store) return null;
  return buildHistogram(name, store.samples, store.edges);
}

/** Returns every known histogram, sorted by name. */
export function getHistograms(): Histogram[] {
  return [...stores.keys()].sort().map((name) => getHistogram(name)).filter((h): h is Histogram => h !== null);
}

/** Clears all histogram state (used by tests). */
export function resetHistograms(): void {
  stores.clear();
}
