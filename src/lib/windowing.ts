/**
 * Time-window aggregation helpers (#1050).
 *
 * A window is a half-open interval `[start, end)` over epoch milliseconds.
 * Points are bucketed by `Math.floor(timestamp / sizeMs) * sizeMs`, so a point
 * exactly on a boundary belongs to the window that starts there and never to
 * the one that ends there. Windows are emitted in ascending order, including
 * empty ones, so a caller can plot a continuous series.
 */

export type WindowSize = 'minute' | 'hour' | 'day' | 'week';

export const WINDOW_SIZE_MS: Record<WindowSize, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
};

export interface TimeWindow {
  /** Inclusive start of the window, epoch milliseconds. */
  start: number;
  /** Exclusive end of the window, epoch milliseconds. */
  end: number;
}

export interface WindowedPoint {
  /** Timestamp of the point, epoch milliseconds. */
  timestamp: number;
  /** Numeric value aggregated by the window functions. */
  value: number;
}

export type WindowAggregate = 'count' | 'sum' | 'avg' | 'min' | 'max';

export interface WindowBucket extends TimeWindow {
  count: number;
  sum: number;
  avg: number;
  min: number | null;
  max: number | null;
}

export interface WindowOptions {
  /** Window length in milliseconds. Must be a positive finite number. */
  sizeMs: number;
  /** Optional inclusive lower bound; defaults to the first point's window. */
  from?: number;
  /** Optional exclusive upper bound; defaults to the last point's window end. */
  to?: number;
}

function assertSize(sizeMs: number): void {
  if (!Number.isFinite(sizeMs) || sizeMs <= 0) {
    throw new RangeError('Window size must be a positive finite number of milliseconds.');
  }
}

/** Start of the window containing `timestamp`. */
export function windowStart(timestamp: number, sizeMs: number): number {
  assertSize(sizeMs);
  return Math.floor(timestamp / sizeMs) * sizeMs;
}

/** The half-open window containing `timestamp`. */
export function windowFor(timestamp: number, sizeMs: number): TimeWindow {
  const start = windowStart(timestamp, sizeMs);
  return { start, end: start + sizeMs };
}

/** True when `timestamp` falls inside `[window.start, window.end)`. */
export function isInWindow(timestamp: number, window: TimeWindow): boolean {
  return timestamp >= window.start && timestamp < window.end;
}

/**
 * Splits `[from, to)` into consecutive windows of `sizeMs`. Returns an empty
 * list when the range is empty or inverted, and never loops forever on a
 * non-positive size.
 */
export function buildWindows(from: number, to: number, sizeMs: number): TimeWindow[] {
  assertSize(sizeMs);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  const windows: TimeWindow[] = [];
  for (let start = windowStart(from, sizeMs); start < to; start += sizeMs) {
    windows.push({ start, end: start + sizeMs });
  }
  return windows;
}

/** Keeps only the points inside `[from, to)`. */
export function filterPoints(
  points: readonly WindowedPoint[],
  from: number,
  to: number,
): WindowedPoint[] {
  return points.filter((point) => point.timestamp >= from && point.timestamp < to);
}

/**
 * Buckets `points` into consecutive windows and computes count/sum/avg/min/max
 * for each. Empty windows are included with `count: 0`, `sum: 0`, `avg: 0` and
 * `min`/`max` of `null`. Non-finite values are ignored rather than poisoning a
 * bucket. Points outside `[from, to)` are dropped.
 */
export function aggregateByWindow(
  points: readonly WindowedPoint[],
  options: WindowOptions,
): WindowBucket[] {
  const { sizeMs } = options;
  assertSize(sizeMs);

  const valid = points.filter((point) => Number.isFinite(point.timestamp) && Number.isFinite(point.value));
  if (valid.length === 0) return [];

  const from = options.from ?? windowStart(Math.min(...valid.map((p) => p.timestamp)), sizeMs);
  const to = options.to ?? windowStart(Math.max(...valid.map((p) => p.timestamp)), sizeMs) + sizeMs;

  const buckets = new Map<number, WindowBucket>();
  for (const window of buildWindows(from, to, sizeMs)) {
    buckets.set(window.start, { ...window, count: 0, sum: 0, avg: 0, min: null, max: null });
  }

  for (const point of valid) {
    if (point.timestamp < from || point.timestamp >= to) continue;
    const bucket = buckets.get(windowStart(point.timestamp, sizeMs));
    if (!bucket) continue;
    bucket.count += 1;
    bucket.sum += point.value;
    bucket.min = bucket.min === null ? point.value : Math.min(bucket.min, point.value);
    bucket.max = bucket.max === null ? point.value : Math.max(bucket.max, point.value);
  }

  return [...buckets.values()]
    .sort((a, b) => a.start - b.start)
    .map((bucket) => ({ ...bucket, avg: bucket.count === 0 ? 0 : bucket.sum / bucket.count }));
}

/** Reads a single aggregate out of a bucket. */
export function aggregateValue(bucket: WindowBucket, aggregate: WindowAggregate): number | null {
  switch (aggregate) {
    case 'count':
      return bucket.count;
    case 'sum':
      return bucket.sum;
    case 'avg':
      return bucket.avg;
    case 'min':
      return bucket.min;
    case 'max':
      return bucket.max;
  }
}

/** Convenience wrapper: aggregate points and project one metric per window. */
export function aggregateSeries(
  points: readonly WindowedPoint[],
  options: WindowOptions,
  aggregate: WindowAggregate,
): Array<TimeWindow & { value: number | null }> {
  return aggregateByWindow(points, options).map((bucket) => ({
    start: bucket.start,
    end: bucket.end,
    value: aggregateValue(bucket, aggregate),
  }));
}
