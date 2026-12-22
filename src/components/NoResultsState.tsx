const GENERAL_SUGGESTIONS = [
  'Try different keywords',
  'Check spelling',
  'Use fewer or more general terms',
  'Search by a related topic',
];

/**
 * Count the characters shared between two strings (case-insensitive).
 * Used to pick a "did you mean" suggestion from search history.
 */
function sharedCharCount(a: string, b: string): number {
  const freq = new Map<string, number>();
  for (const ch of a.toLowerCase()) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let count = 0;
  for (const ch of b.toLowerCase()) {
    const remaining = freq.get(ch) ?? 0;
    if (remaining > 0) {
      count += 1;
      freq.set(ch, remaining - 1);
    }
  }
  return count;
}

/**
 * Find the history entry most similar to `query` by shared character count.
 * Returns `null` when `history` is empty or when the best match is `query`
 * itself.
 */
function findClosestMatch(query: string, history: string[]): string | null {
  if (history.length === 0) return null;

  let best: string | null = null;
  let bestScore = 0;

  for (const entry of history) {
    if (entry.toLowerCase() === query.toLowerCase()) continue;
    const score = sharedCharCount(query, entry);
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  return best;
}

export interface NoResultsStateProps {
  /** The query that produced no results. */
  query: string;
  /** Previous search history used to generate a "did you mean" suggestion. */
  searchHistory?: string[];
  /** Override the general suggestion list (defaults to built-in tips). */
  generalSuggestions?: string[];
  /** Called when the user clicks a suggestion. */
  onSuggestionClick?: (suggestion: string) => void;
}

/**
 * Empty-state UI shown when a search returns zero results.
 *
 * Shows:
 * - A "No results found" headline for the query.
 * - A "Did you mean: {suggestion}" prompt if a close match exists in history.
 * - A list of general search tips.
 */
export default function NoResultsState({
  query,
  searchHistory = [],
  generalSuggestions = GENERAL_SUGGESTIONS,
  onSuggestionClick,
}: NoResultsStateProps) {
  const suggestion = findClosestMatch(query, searchHistory);

  return (
    <div className="no-results-state" role="status" aria-live="polite">
      <p className="no-results-state__message">
        No results found for &quot;{query}&quot;
      </p>

      {suggestion !== null && (
        <p className="no-results-state__did-you-mean">
          Did you mean:{' '}
          <button
            type="button"
            className="no-results-state__suggestion-link"
            onClick={() => onSuggestionClick?.(suggestion)}
          >
            {suggestion}
          </button>
        </p>
      )}

      <ul className="no-results-state__tips" aria-label="Search suggestions">
        {generalSuggestions.map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
    </div>
  );
}
