export interface SearchSuggestion {
  id: string;
  label: string;
  description?: string;
}

export interface SearchDocument {
  id: string;
  title: string;
  content: string;
  tags?: string[];
  category?: string;
  status?: string;
  updatedAt?: string;
}

export interface SearchResult {
  id: string;
  title: string;
  content: string;
  score: number;
  highlights: string[];
  category?: string;
  status?: string;
  updatedAt?: string;
}

export interface SearchOptions {
  limit?: number;
  offset?: number;
  category?: string;
  status?: string;
  from?: string;
  to?: string;
}

export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 100;

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is',
  'it', 'of', 'on', 'or', 'that', 'the', 'to', 'with',
]);

const K1 = 1.5;
const B = 0.75;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

interface IndexedDocument extends SearchDocument {
  tokens: Map<string, number>;
  length: number;
}

function buildIndex(documents: SearchDocument[]): IndexedDocument[] {
  return documents.map((doc) => {
    const tokens = new Map<string, number>();
    const allTokens = tokenize(
      `${doc.title} ${doc.content} ${(doc.tags ?? []).join(' ')}`
    );
    for (const token of allTokens) {
      tokens.set(token, (tokens.get(token) ?? 0) + 1);
    }
    return { ...doc, tokens, length: allTokens.length };
  });
}

function rankDocuments(
  index: IndexedDocument[],
  queryTokens: string[]
): SearchResult[] {
  if (queryTokens.length === 0) {
    return [];
  }

  const totalDocs = index.length;
  const avgLength =
    totalDocs > 0
      ? index.reduce((sum, doc) => sum + doc.length, 0) / totalDocs
      : 0;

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
        category: doc.category,
        status: doc.status,
        updatedAt: doc.updatedAt,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

function matchesFilters(doc: SearchDocument, options: SearchOptions): boolean {
  if (options.category && doc.category !== options.category) {
    return false;
  }
  if (options.status && doc.status !== options.status) {
    return false;
  }
  if (options.from || options.to) {
    const updated = doc.updatedAt ? Date.parse(doc.updatedAt) : Number.NaN;
    if (Number.isNaN(updated)) {
      return false;
    }
    if (options.from) {
      const from = Date.parse(options.from);
      if (!Number.isNaN(from) && updated < from) {
        return false;
      }
    }
    if (options.to) {
      const to = Date.parse(options.to);
      if (!Number.isNaN(to) && updated > to) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Rank and filter documents for a free-text query. Filtering happens before
 * ranking so that pagination offsets apply to the filtered result set.
 */
export function searchDocuments(
  documents: SearchDocument[],
  query: string,
  options: SearchOptions = {}
): SearchResult[] {
  const filtered = documents.filter((doc) => matchesFilters(doc, options));
  const index = buildIndex(filtered);
  const ranked = rankDocuments(index, tokenize(query));

  const offset = Math.max(0, options.offset ?? 0);
  const rawLimit = options.limit ?? DEFAULT_SEARCH_LIMIT;
  const limit = Math.min(Math.max(1, rawLimit), MAX_SEARCH_LIMIT);

  return ranked.slice(offset, offset + limit);
}

/**
 * Async entry point used by the `/api/search` route. There is no persisted
 * document store wired up yet, so this always searches an empty corpus;
 * once one exists, swap the `[]` below for the real document source.
 */
export async function search(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
  return searchDocuments([], query, options);
}

/**
 * Filter suggestions by a query, matching case-insensitively against the
 * label and optional description. Results are ranked so that prefix matches
 * on the label come first, followed by substring matches, then description
 * matches. An empty query returns all suggestions.
 */
export function filterSuggestions(
  suggestions: SearchSuggestion[],
  query: string
): SearchSuggestion[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return suggestions;
  }

  const scored: { suggestion: SearchSuggestion; score: number }[] = [];

  for (const suggestion of suggestions) {
    const label = suggestion.label.toLowerCase();
    const description = (suggestion.description ?? '').toLowerCase();

    let score = -1;
    if (label.startsWith(normalized)) {
      score = 0;
    } else if (label.includes(normalized)) {
      score = 1;
    } else if (description.includes(normalized)) {
      score = 2;
    }

    if (score !== -1) {
      scored.push({ suggestion, score });
    }
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.map((entry) => entry.suggestion);
}

/**
 * Return the index of the suggestion that should be highlighted for a given
 * query, or -1 when there are no matches. Used by the autocomplete list to
 * keep the active option in sync with the typed query.
 */
export function getActiveSuggestionIndex(
  suggestions: SearchSuggestion[],
  query: string
): number {
  const matches = filterSuggestions(suggestions, query);
  return matches.length > 0 ? 0 : -1;
}
