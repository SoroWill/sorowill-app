/**
 * Deterministic, statistically valid sampling for app data analysis (#1051).
 *
 * Strategy: consistent hash sampling. Each unit of data (a request, an event, a user) is
 * hashed with FNV-1a and mapped to a uniform bucket in [0, 1). A unit is kept when its bucket
 * is below the configured rate. Because the decision depends only on the unit's key, the same
 * key is always kept or dropped, so samples are reproducible and unbiased: every unit has
 * exactly `rate` probability of inclusion, independent of arrival order or process restarts.
 *
 * Performance: hashing is O(len(key)) with no allocation beyond the string itself, and the
 * hot path is a single integer multiply + compare. No randomness, no locks, no state.
 */

/** FNV-1a 32-bit hash. Stable across processes and platforms. */
export function hashKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Maps a key to a uniform bucket in [0, 1). */
export function bucketFor(key: string): number {
  return hashKey(key) / 0x100000000;
}

/** Clamps a sampling rate into [0, 1]; non-finite values disable sampling. */
export function normaliseRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  if (rate >= 1) return 1;
  return rate;
}

/**
 * True when `key` falls inside the sample for `rate`.
 * `rate <= 0` keeps nothing, `rate >= 1` keeps everything.
 */
export function shouldSample(key: string, rate: number): boolean {
  const r = normaliseRate(rate);
  if (r === 0) return false;
  if (r === 1) return true;
  return bucketFor(key) < r;
}

/**
 * Reads a sampling rate from an environment variable, defaulting to `fallback`.
 * Invalid or missing values fall back rather than throwing.
 */
export function samplingRateFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return normaliseRate(fallback);
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? normaliseRate(parsed) : normaliseRate(fallback);
}

export interface SampleSummary {
  /** Number of units observed before sampling. */
  total: number;
  /** Number of units kept in the sample. */
  sampled: number;
  /** Effective inclusion probability (sampled / total), 0 when nothing was observed. */
  observedRate: number;
  /** Horvitz-Thompson estimate of the population total: sampled / rate. */
  estimatedTotal: number;
}

/**
 * Summarises a sample so downstream analysis can reweight it back to the population.
 * The Horvitz-Thompson estimator `sampled / rate` is unbiased for the true total.
 */
export function summariseSample(total: number, sampled: number, rate: number): SampleSummary {
  const r = normaliseRate(rate);
  return {
    total,
    sampled,
    observedRate: total === 0 ? 0 : sampled / total,
    estimatedTotal: r === 0 ? 0 : Math.round(sampled / r),
  };
}
