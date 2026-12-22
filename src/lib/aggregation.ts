/**
 * Generic data aggregation helpers (#1049).
 *
 * Small, dependency-free building blocks for summarising collections of records:
 *   - `aggregate` reduces a list to a single value,
 *   - `groupBy` buckets records by a derived key,
 *   - `sortBy` returns a new, stably sorted array.
 *
 * All helpers are pure: inputs are never mutated.
 */

export type Selector<T, K> = (item: T) => K;

export type SortDirection = 'asc' | 'desc';

export interface SortOptions<T> {
  direction?: SortDirection;
  /** Comparator used when the selected values are not directly comparable. */
  compare?: (a: T, b: T) => number;
}

export interface GroupSummary<T> {
  key: string;
  items: T[];
  count: number;
}

/**
 * Reduce `items` to a single value using `reducer`, starting from `initial`.
 * Mirrors `Array.prototype.reduce` but tolerates readonly inputs.
 */
export function aggregate<T, A>(
  items: readonly T[],
  reducer: (accumulator: A, item: T, index: number) => A,
  initial: A,
): A {
  let accumulator = initial;
  for (let index = 0; index < items.length; index += 1) {
    accumulator = reducer(accumulator, items[index], index);
  }
  return accumulator;
}

/** Sum a numeric projection of `items`. Non-finite values are ignored. */
export function sumBy<T>(items: readonly T[], select: Selector<T, number>): number {
  return aggregate(
    items,
    (total, item) => {
      const value = select(item);
      return Number.isFinite(value) ? total + value : total;
    },
    0,
  );
}

/** Arithmetic mean of a numeric projection; returns 0 for an empty list. */
export function averageBy<T>(items: readonly T[], select: Selector<T, number>): number {
  const values = items.map(select).filter((value) => Number.isFinite(value));
  if (values.length === 0) return 0;
  return sumBy(values, (value) => value) / values.length;
}

/** Count items, optionally only those matching `predicate`. */
export function countBy<T>(items: readonly T[], predicate?: (item: T) => boolean): number {
  if (!predicate) return items.length;
  return aggregate(items, (count, item) => (predicate(item) ? count + 1 : count), 0);
}

/**
 * Bucket `items` by the string key returned from `select`.
 * Insertion order of keys is preserved; every bucket keeps the input order.
 */
export function groupBy<T>(items: readonly T[], select: Selector<T, string>): Record<string, T[]> {
  const groups: Record<string, T[]> = {};
  for (const item of items) {
    const key = select(item);
    const bucket = groups[key];
    if (bucket) {
      bucket.push(item);
    } else {
      groups[key] = [item];
    }
  }
  return groups;
}

/**
 * Like `groupBy`, but returns an array of summaries with counts, which is
 * convenient for rendering and for feeding into `sortBy`.
 */
export function groupSummaries<T>(
  items: readonly T[],
  select: Selector<T, string>,
): GroupSummary<T>[] {
  const groups = groupBy(items, select);
  return Object.keys(groups).map((key) => ({
    key,
    items: groups[key],
    count: groups[key].length,
  }));
}

function defaultCompare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime();
  }
  return String(a).localeCompare(String(b));
}

/**
 * Return a new array sorted by the value returned from `select`.
 * The sort is stable and never mutates the input.
 */
export function sortBy<T>(
  items: readonly T[],
  select: Selector<T, unknown>,
  options: SortOptions<T> = {},
): T[] {
  const direction = options.direction === 'desc' ? -1 : 1;
  const compare = options.compare;
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const result = compare
        ? compare(left.item, right.item)
        : defaultCompare(select(left.item), select(right.item));
      if (result !== 0) return result * direction;
      return left.index - right.index;
    })
    .map(({ item }) => item);
}

/** Sort group summaries by count, largest first by default. */
export function sortGroupsByCount<T>(
  groups: readonly GroupSummary<T>[],
  direction: SortDirection = 'desc',
): GroupSummary<T>[] {
  return sortBy(groups, (group) => group.count, { direction });
}
