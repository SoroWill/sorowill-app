/**
 * Returns a prompt string that can be sent to an LLM to generate search
 * query suggestions related to the given query.
 */
export function buildPrompt(query: string): string {
  return `Suggest 5 search queries related to: ${query}`;
}

/** Shared in-memory cache for AI suggestions. Pre-populate in tests. */
export const suggestionsCache = new Map<string, string[]>();

/**
 * Return AI-generated query suggestions for `query`.
 *
 * - Checks `cache` first; returns the cached value immediately on a hit.
 * - On a cache miss, calls `POST /api/ai-suggestions` with the query and
 *   stores the result before returning it.
 *
 * @param query  The user's search query.
 * @param cache  The cache to check and populate (defaults to the module-level
 *               `suggestionsCache`). Pass a custom `Map` in tests to avoid
 *               polluting the shared cache.
 */
export async function getAISuggestions(
  query: string,
  cache: Map<string, string[]> = suggestionsCache,
): Promise<string[]> {
  const key = query.trim().toLowerCase();

  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const response = await fetch('/api/ai-suggestions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });

  if (!response.ok) {
    return [];
  }

  const data = (await response.json()) as { suggestions?: unknown };
  const suggestions = Array.isArray(data.suggestions)
    ? (data.suggestions as string[]).filter((s) => typeof s === 'string')
    : [];

  cache.set(key, suggestions);
  return suggestions;
}
