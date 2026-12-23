'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { sortBy, type SortDirection } from '../lib/sorting';

export type { SortDirection };

export interface SortRule {
  key: string;
  direction: SortDirection;
  /** Reverse the comparison for this rule (alias of direction: 'desc'). */
  reverse?: boolean;
}

export interface DataTableFilterOption {
  label: string;
  value: string;
}

/** Operators supported by column filters (#1047). */
export type FilterOperator =
  | 'contains'
  | 'notContains'
  | 'equals'
  | 'notEquals'
  | 'startsWith'
  | 'endsWith'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'in'
  | 'notIn'
  | 'isEmpty'
  | 'isNotEmpty';

/** A single column filter condition. */
export interface FilterCondition {
  key: string;
  operator?: FilterOperator;
  value?: string | number | boolean | Date | null;
  /** Upper bound for the `between` operator. */
  valueTo?: string | number | boolean | Date | null;
  /** Candidate values for the `in` / `notIn` operators. */
  values?: Array<string | number | boolean>;
}

/** A group of conditions combined with a boolean operator. */
export interface FilterGroup {
  logic?: 'and' | 'or';
  conditions: FilterNode[];
}

export type FilterNode = FilterCondition | FilterGroup;

export function isFilterGroup(node: FilterNode): node is FilterGroup {
  return Array.isArray((node as FilterGroup).conditions);
}

export interface DataTableColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  filterable?: boolean;
  filterType?: 'text' | 'select';
  filterOptions?: DataTableFilterOption[];
  accessor?: (row: T) => string | number | boolean | Date | null | undefined;
  render?: (row: T) => ReactNode;
  sortComparator?: (a: T, b: T) => number;
}

export interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  getRowKey?: (row: T, index: number) => string;
  ariaLabel?: string;
  emptyMessage?: string;
  className?: string;
  /** Sorting (#965) */
  defaultSort?: SortRule[];
  multiSort?: boolean;
  onSortChange?: (sorts: SortRule[]) => void;
  /** Filtering (#966) */
  filterable?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Pagination (#967) */
  paginated?: boolean;
  defaultPageSize?: number;
  pageSizeOptions?: number[];
}

function getCellValue<T>(row: T, column: DataTableColumn<T>): string | number | boolean | Date | null | undefined {
  if (column.accessor) {
    return column.accessor(row);
  }
  const record = row as Record<string, unknown>;
  const raw = record[column.key];
  if (raw === null || raw === undefined) return raw;
  if (raw instanceof Date || typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return raw;
  }
  return String(raw);
}

function compareValues(
  a: string | number | boolean | Date | null | undefined,
  b: string | number | boolean | Date | null | undefined,
): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime();
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Sort rows according to an ordered list of sort rules (multi-column sort).
 */
export function sortRows<T>(rows: T[], columns: DataTableColumn<T>[], sortRules: SortRule[]): T[] {
  if (sortRules.length === 0) return rows;
  const colMap = new Map(columns.map((c) => [c.key, c]));

  const criteria = sortRules
    .map((rule) => {
      const col = colMap.get(rule.key);
      if (!col) return null;
      return {
        key: col.key,
        accessor: (row: T) => getCellValue(row, col),
        reverse: rule.reverse ?? rule.direction === 'desc',
        comparator: col.sortComparator
          ? (a: unknown, b: unknown) => col.sortComparator!(a as T, b as T)
          : undefined,
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
      };
    })
    .filter((criterion): criterion is NonNullable<typeof criterion> => criterion !== null);

  if (criteria.length === 0) return rows;
  return sortBy(rows, criteria);
}

/**
 * Filter rows using per-column filters and an optional global search query (logical AND).
 */
export function filterRows<T>(
  rows: T[],
  columns: DataTableColumn<T>[],
  columnFilters: Record<string, string>,
  globalQuery = '',
): T[] {
  const activeFilters = Object.entries(columnFilters).filter(([, value]) => value.trim() !== '');
  const trimmedGlobal = globalQuery.trim().toLowerCase();

  if (activeFilters.length === 0 && trimmedGlobal === '') {
    return rows;
  }

  const colMap = new Map(columns.map((c) => [c.key, c]));

  return rows.filter((row) => {
    for (const [key, filterValue] of activeFilters) {
      const col = colMap.get(key);
      if (!col) continue;
      const cellStr = String(getCellValue(row, col) ?? '').toLowerCase();
      const target = filterValue.trim().toLowerCase();
      if (col.filterType === 'select') {
        if (cellStr !== target) return false;
      } else if (!cellStr.includes(target)) {
        return false;
      }
    }

    if (trimmedGlobal !== '') {
      const matchesAny = columns.some((col) => {
        const cellStr = String(getCellValue(row, col) ?? '').toLowerCase();
        return cellStr.includes(trimmedGlobal);
      });
      if (!matchesAny) return false;
    }

    return true;
  });
}

/**
 * Slice rows for the requested 1-based page and page size.
 */
export function paginateRows<T>(rows: T[], page: number, pageSize: number): {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
} {
  const totalCount = rows.length;
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalCount / safeSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * safeSize;
  const items = rows.slice(start, start + safeSize);

  return {
    items,
    page: safePage,
    pageSize: safeSize,
    totalCount,
    totalPages,
    startIndex: totalCount === 0 ? 0 : start + 1,
    endIndex: totalCount === 0 ? 0 : start + items.length,
  };
}

function getVisiblePages(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p += 1) {
    pages.push(p);
  }
  if (right < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

/**
 * Reusable data table with sorting (#965), filtering (#966), and pagination (#967).
 */
export function DataTable<T>({
  data,
  columns,
  getRowKey,
  ariaLabel = 'Data table',
  emptyMessage = 'No matching records.',
  className = '',
  defaultSort = [],
  multiSort = true,
  onSortChange,
  filterable,
  searchable = true,
  searchPlaceholder = 'Search...',
  paginated = true,
  defaultPageSize = 10,
  pageSizeOptions = [10, 25, 50, 100],
}: DataTableProps<T>) {
  const [sortRules, setSortRules] = useState<SortRule[]>(defaultSort);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [globalQuery, setGlobalQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const baseId = useId();

  const filterableColumns = useMemo(() => columns.filter((col) => col.filterable), [columns]);
  const showFilterBar = Boolean(filterable) || filterableColumns.length > 0;
  const hasActiveFilters =
    globalQuery.trim() !== '' || Object.values(columnFilters).some((v) => v.trim() !== '');

  function handleSort(columnKey: string, shiftKey: boolean) {
    const existingIndex = sortRules.findIndex((rule) => rule.key === columnKey);
    let nextRules: SortRule[];

    if (multiSort && shiftKey) {
      if (existingIndex === -1) {
        nextRules = [...sortRules, { key: columnKey, direction: 'asc' }];
      } else {
        const current = sortRules[existingIndex];
        if (current.direction === 'asc') {
          nextRules = sortRules.map((rule, idx) =>
            idx === existingIndex ? { ...rule, direction: 'desc' } : rule,
          );
        } else {
          nextRules = sortRules.filter((_, idx) => idx !== existingIndex);
        }
      }
    } else if (existingIndex !== -1 && sortRules.length === 1) {
      const current = sortRules[0];
      nextRules =
        current.direction === 'asc' ? [{ key: columnKey, direction: 'desc' }] : [];
    } else {
      nextRules = [{ key: columnKey, direction: 'asc' }];
    }

    setSortRules(nextRules);
    setPage(1);
    onSortChange?.(nextRules);
  }

  function handleColumnFilterChange(key: string, value: string) {
    setColumnFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }

  function handleGlobalQueryChange(value: string) {
    setGlobalQuery(value);
    setPage(1);
  }

  function handleClearFilters() {
    setColumnFilters({});
    setGlobalQuery('');
    setPage(1);
  }

  function handlePageSizeChange(nextSize: number) {
    setPageSize(nextSize);
    setPage(1);
  }

  const filteredData = useMemo(
    () => filterRows(data, columns, columnFilters, globalQuery),
    [data, columns, columnFilters, globalQuery],
  );

  const sortedData = useMemo(
    () => sortRows(filteredData, columns, sortRules),
    [filteredData, columns, sortRules],
  );

  const pagination = useMemo(
    () =>
      paginated
        ? paginateRows(sortedData, page, pageSize)
        : {
            items: sortedData,
            page: 1,
            pageSize: Math.max(1, sortedData.length),
            totalCount: sortedData.length,
            totalPages: 1,
            startIndex: sortedData.length === 0 ? 0 : 1,
            endIndex: sortedData.length,
          },
    [paginated, sortedData, page, pageSize],
  );

  const inputClass =
    'rounded-lg border border-white/10 bg-will-dark px-2.5 py-1.5 text-xs text-will-light placeholder:text-will-light/40 focus:border-white/30 focus:outline-none';

  return (
    <section
      aria-label={ariaLabel}
      className={`rounded-xl border border-white/10 bg-white/5 p-4 space-y-3 ${className}`}
    >
      {showFilterBar && (
        <div className="flex flex-wrap items-end gap-2" role="search" aria-label="Filter table">
          {searchable && (
            <label htmlFor={`${baseId}-search`} className="flex flex-col gap-1 text-xs text-will-light/70">
              <span>Search</span>
              <input
                id={`${baseId}-search`}
                type="search"
                value={globalQuery}
                onChange={(e) => handleGlobalQueryChange(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label="Search table"
                className={inputClass}
              />
            </label>
          )}

          {filterableColumns.map((col) => {
            const filterId = `${baseId}-filter-${col.key}`;
            const value = columnFilters[col.key] ?? '';
            const useSelect = col.filterType === 'select' || (col.filterOptions && col.filterOptions.length > 0);

            return (
              <label key={col.key} htmlFor={filterId} className="flex flex-col gap-1 text-xs text-will-light/70">
                <span>{col.header}</span>
                {useSelect ? (
                  <select
                    id={filterId}
                    aria-label={`Filter ${col.header}`}
                    value={value}
                    onChange={(e) => handleColumnFilterChange(col.key, e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All</option>
                    {(col.filterOptions ?? []).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={filterId}
                    type="text"
                    aria-label={`Filter ${col.header}`}
                    placeholder={`Filter ${col.header}...`}
                    value={value}
                    onChange={(e) => handleColumnFilterChange(col.key, e.target.value)}
                    className={inputClass}
                  />
                )}
              </label>
            );
          })}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-will-light/80 hover:bg-white/10"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 text-will-light/60">
              {columns.map((col) => {
                const sortIdx = sortRules.findIndex((r) => r.key === col.key);
                const activeSort = sortIdx !== -1 ? sortRules[sortIdx] : undefined;
                const ariaSort: 'ascending' | 'descending' | 'none' | undefined = col.sortable
                  ? activeSort
                    ? activeSort.direction === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                  : undefined;

                return (
                  <th key={col.key} scope="col" aria-sort={ariaSort} className="px-3 py-2 font-medium">
                    {col.sortable ? (
                      <button
                        type="button"
                        onClick={(e) => handleSort(col.key, e.shiftKey)}
                        className="inline-flex items-center gap-1.5 font-medium text-will-light/80 hover:text-will-light"
                      >
                        <span>{col.header}</span>
                        <span aria-hidden="true" className="text-[10px]">
                          {activeSort ? (activeSort.direction === 'asc' ? '▲' : '▼') : '⇅'}
                        </span>
                        {activeSort && sortRules.length > 1 && (
                          <span
                            data-testid={`sort-priority-${col.key}`}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-white/15 text-[10px] text-will-light"
                          >
                            {sortIdx + 1}
                          </span>
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {pagination.items.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-6 text-center text-will-light/60">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              pagination.items.map((row, index) => {
                const absoluteIndex = (pagination.page - 1) * pagination.pageSize + index;
                const rowKey = getRowKey ? getRowKey(row, absoluteIndex) : String(absoluteIndex);
                return (
                  <tr key={rowKey} className="hover:bg-white/5">
                    {columns.map((col) => {
                      const raw = getCellValue(row, col);
                      const content = col.render
                        ? col.render(row)
                        : raw instanceof Date
                          ? raw.toISOString()
                          : raw == null
                            ? ''
                            : String(raw);
                      return (
                        <td key={col.key} className="px-3 py-2 text-will-light/90">
                          {content}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {paginated && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs text-will-light/70">
          <div className="flex items-center gap-3">
            <span data-testid="table-total-count">
              {pagination.totalCount === 0
                ? 'Showing 0 of 0'
                : `Showing ${pagination.startIndex}–${pagination.endIndex} of ${pagination.totalCount}`}
            </span>
            <label htmlFor={`${baseId}-page-size`} className="inline-flex items-center gap-1.5">
              <span>Rows per page</span>
              <select
                id={`${baseId}-page-size`}
                aria-label="Rows per page"
                value={pagination.pageSize}
                onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                className="rounded border border-white/10 bg-will-dark px-2 py-1 text-xs text-will-light"
              >
                {pageSizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <nav aria-label="Pagination" className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={pagination.page <= 1}
              className="rounded border border-white/10 px-2.5 py-1 text-xs text-will-light/80 hover:bg-white/10 disabled:opacity-40"
            >
              Previous
            </button>

            {getVisiblePages(pagination.page, pagination.totalPages).map((entry, idx) =>
              entry === 'ellipsis' ? (
                <span key={`ellipsis-${idx}`} className="px-1.5 text-will-light/40">
                  …
                </span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  aria-current={entry === pagination.page ? 'page' : undefined}
                  onClick={() => setPage(entry)}
                  className={`rounded border px-2.5 py-1 text-xs ${
                    entry === pagination.page
                      ? 'border-white/40 bg-white/15 font-semibold text-will-light'
                      : 'border-white/10 text-will-light/80 hover:bg-white/10'
                  }`}
                >
                  {entry}
                </button>
              ),
            )}

            <button
              type="button"
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              disabled={pagination.page >= pagination.totalPages}
              className="rounded border border-white/10 px-2.5 py-1 text-xs text-will-light/80 hover:bg-white/10 disabled:opacity-40"
            >
              Next
            </button>
          </nav>
        </div>
      )}
    </section>
  );
}
