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

  const totalDocs = index.length;
  const avgLength =
    totalDocs > 0 ? index.reduce((sum, doc) => sum + doc.length, 0) / totalDocs : 0;

  const documentFrequency = new Map<string, number>();
  for (const token of queryTokens) {
    let count = 0;
    for (const doc of index) {
      if (doc.tokens.has(token)) {
        count += 1;
      }
    }
    documentFrequency.set(token, count);
  }

  const results: SearchResult[] = [];

  for (const doc of index) {
    let score = 0;
    const highlights: string[] = [];

    for (const token of queryTokens) {
      const termFrequency = doc.tokens.get(token) ?? 0;
      if (termFrequency === 0) {
        continue;
      }

      const df = documentFrequency.get(token) ?? 0;
      const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
      const lengthNorm =
        avgLength > 0 ? 1 - B + B * (doc.length / avgLength) : 1;
      const tf = (termFrequency * (K1 + 1)) / (termFrequency + K1 * lengthNorm);

      score += idf * tf;
      highlights.push(token);
    }

    if (score > 0) {
      results.push({
        id: doc.id,
        title: doc.title,
        content: doc.content,
        score,
        highlights,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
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
