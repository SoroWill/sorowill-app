import { NextRequest, NextResponse } from "next/server";
import { paginateCursor, paginateOffset, parsePaginationParams } from "@/lib/pagination";

export interface SearchDocument {
  id: string;
  title: string;
  content: string;
  tags?: string[];
}

export interface SearchResult {
  id: string;
  title: string;
  content: string;
  score: number;
  highlights: string[];
}

interface IndexedDocument extends SearchDocument {
  tokens: Map<string, number>;
  length: number;
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "with",
]);

const K1 = 1.5;
const B = 0.75;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function buildIndex(documents: SearchDocument[]): IndexedDocument[] {
  return documents.map((doc) => {
    const tokens = new Map<string, number>();
    const allTokens = tokenize(`${doc.title} ${doc.content} ${(doc.tags ?? []).join(" ")}`);
    for (const token of allTokens) {
      tokens.set(token, (tokens.get(token) ?? 0) + 1);
    }
    return { ...doc, tokens, length: allTokens.length };
  });
}

function parseQuery(query: string): string[] {
  return tokenize(query);
}

function rankDocuments(index: IndexedDocument[], queryTokens: string[]): SearchResult[] {
  if (queryTokens.length === 0) {
    return [];
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q") ?? "";
  const queryTokens = parseQuery(query);
  const { limit, offset, cursor } = parsePaginationParams(request.nextUrl.searchParams);

  if (queryTokens.length === 0) {
    return NextResponse.json({ query, results: [], total: 0, limit, offset, hasMore: false, nextCursor: null });
  }

  const documents: SearchDocument[] = [];
  const index = buildIndex(documents);
  const results = rankDocuments(index, queryTokens);
  const page = cursor
    ? paginateCursor(results, { limit, cursor })
    : paginateOffset(results, { limit, offset });

  return NextResponse.json({
    query,
    results: page.items,
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    hasMore: page.hasMore,
    nextCursor: page.nextCursor,
  });
}

export function searchDocuments(
  documents: SearchDocument[],
  query: string
): SearchResult[] {
  const index = buildIndex(documents);
  const queryTokens = parseQuery(query);
  return rankDocuments(index, queryTokens);
}
