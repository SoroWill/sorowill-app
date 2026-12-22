/**
 * Multi-field sorting utilities (#1046).
 *
 * Supports an ordered list of sort criteria, each with an optional reverse
 * direction, plus stable, non-mutating behaviour and a fast path for the
 * common single-criterion case.
 */

export type SortDirection = 'asc' | 'desc';

export type SortValue = string | number | boolean | Date | null | undefined;

export interface SortCriterion<T> {
  /** Field name on the row, or an explicit accessor. */
  key?: string;
  accessor?: (row: T) => SortValue;
  direction?: SortDirection;
  /** Reverse the comparison for this criterion (alias of direction: 'desc'). */
  reverse?: boolean;
  /** Custom comparator; receives raw values, returns negative/zero/positive. */
  comparator?: (a: SortValue, b: SortValue) => number;
}

export type SortSpec<T> = SortCriterion<T> | SortCriterion<T>[];

function readValue<T>(row: T, criterion: SortCriterion<T>): SortValue {
  if (criterion.accessor) return criterion.accessor(row);
  if (criterion.key === undefined) return undefined;
  const raw = (row as Record<string, unknown>)[criterion.key];
  if (raw === null || raw === undefined) return raw as SortValue;
  if (raw instanceof Date || typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return raw;
  }
  return String(raw);
}

/** Compare two values of possibly different types without throwing. */
export function compareSortValues(a: SortValue, b: SortValue): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;

  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function isReverse(criterion: SortCriterion<unknown>): boolean {
  if (criterion.reverse !== undefined) return criterion.reverse;
  return criterion.direction === 'desc';
}

/**
 * Sort `rows` by one or more criteria. Returns a new array; the input is
 * never mutated. Ties fall through to the next criterion, and rows that are
 * equal on every criterion keep their original relative order (stable).
 */
export function sortBy<T>(rows: readonly T[], spec: SortSpec<T>): T[] {
  const criteria = (Array.isArray(spec) ? spec : [spec]).filter(Boolean);
  if (criteria.length === 0 || rows.length < 2) return [...rows];

  // Pre-compute values once per row/criterion: O(n * k) instead of O(n log n * k) reads.
  const decorated = rows.map((row, index) => ({
    row,
    index,
    values: criteria.map((criterion) => readValue(row, criterion)),
  }));

  decorated.sort((left, right) => {
    for (let i = 0; i < criteria.length; i += 1) {
      const criterion = criteria[i];
      const a = left.values[i];
      const b = right.values[i];
      const cmp = criterion.comparator ? criterion.comparator(a, b) : compareSortValues(a, b);
      if (cmp !== 0) return isReverse(criterion) ? -cmp : cmp;
    }
    return left.index - right.index;
  });

  return decorated.map((entry) => entry.row);
}

/** Convenience wrapper: sort by a single field, optionally reversed. */
export function sortByField<T>(
  rows: readonly T[],
  key: string,
  options: { reverse?: boolean; direction?: SortDirection; accessor?: (row: T) => SortValue } = {},
): T[] {
  return sortBy(rows, [
    {
      key,
      accessor: options.accessor,
      reverse: options.reverse,
      direction: options.direction,
    },
  ]);
}

/** Reverse a sort spec, flipping every criterion's direction. */
export function reverseSortSpec<T>(spec: SortSpec<T>): SortCriterion<T>[] {
  const criteria = Array.isArray(spec) ? spec : [spec];
  return criteria.map((criterion) => ({
    ...criterion,
    reverse: !isReverse(criterion),
    direction: isReverse(criterion) ? 'asc' : 'desc',
  }));
}
