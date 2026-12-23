/**
 * Shared pagination helpers (#1048): offset and cursor pagination over an
 * in-memory result list, always reporting the total count.
 */

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export interface PageInfo {
  /** Total number of items across all pages. */
  total: number;
  /** Page size actually applied (clamped to 1..MAX_PAGE_LIMIT). */
  limit: number;
  /** Offset of the first item on this page. */
  offset: number;
  /** True when more items exist after this page. */
  hasMore: boolean;
}

export interface OffsetPage<T> extends PageInfo {
  items: T[];
  /** Cursor pointing at the next page, or null on the last page. */
  nextCursor: string | null;
}

export interface CursorPage<T> extends PageInfo {
  items: T[];
  /** Cursor pointing at the next page, or null on the last page. */
  nextCursor: string | null;
  /** Cursor pointing at the previous page, or null on the first page. */
  prevCursor: string | null;
}

export interface OffsetParams {
  limit?: number;
  offset?: number;
}

export interface CursorParams {
  limit?: number;
  cursor?: string | null;
}

/** Clamps a requested limit into 1..MAX_PAGE_LIMIT, falling back to the default. */
export function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_PAGE_LIMIT;
  return Math.min(Math.max(Math.floor(limit), 1), MAX_PAGE_LIMIT);
}

/** Clamps a requested offset to a non-negative integer. */
export function normalizeOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset)) return 0;
  return Math.max(Math.floor(offset), 0);
}

/** Encodes an offset as an opaque cursor string. */
export function encodeCursor(offset: number): string {
  return Buffer.from(String(normalizeOffset(offset)), 'utf8').toString('base64url');
}

/** Decodes a cursor back into an offset; invalid cursors resolve to 0. */
export function decodeCursor(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^\d+$/.test(decoded)) return 0;
  return normalizeOffset(Number(decoded));
}

/** Slices `items` using offset pagination and reports the total count. */
export function paginateOffset<T>(items: readonly T[], params: OffsetParams = {}): OffsetPage<T> {
  const limit = normalizeLimit(params.limit);
  const offset = normalizeOffset(params.offset);
  const total = items.length;
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const hasMore = nextOffset < total;
  return {
    items: page,
    total,
    limit,
    offset,
    hasMore,
    nextCursor: hasMore ? encodeCursor(nextOffset) : null,
  };
}

/** Slices `items` using cursor pagination and reports the total count. */
export function paginateCursor<T>(items: readonly T[], params: CursorParams = {}): CursorPage<T> {
  const limit = normalizeLimit(params.limit);
  const offset = decodeCursor(params.cursor);
  const total = items.length;
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const hasMore = nextOffset < total;
  return {
    items: page,
    total,
    limit,
    offset,
    hasMore,
    nextCursor: hasMore ? encodeCursor(nextOffset) : null,
    prevCursor: offset > 0 ? encodeCursor(Math.max(offset - limit, 0)) : null,
  };
}

/** Reads `limit`, `offset` and `cursor` from a query string into pagination params. */
export function parsePaginationParams(searchParams: URLSearchParams): {
  limit: number;
  offset: number;
  cursor: string | null;
} {
  const rawLimit = searchParams.get('limit');
  const rawOffset = searchParams.get('offset');
  return {
    limit: normalizeLimit(rawLimit === null ? undefined : Number(rawLimit)),
    offset: normalizeOffset(rawOffset === null ? undefined : Number(rawOffset)),
    cursor: searchParams.get('cursor'),
  };
}
