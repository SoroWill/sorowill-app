export interface SearchSuggestion {
  id: string;
  label: string;
  description?: string;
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
