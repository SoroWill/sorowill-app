import { useMemo, useState } from 'react';
import NoResultsState from './NoResultsState';
import { getRelatedSearches } from '../lib/relatedSearches';

export interface SearchBarProps {
  suggestions: string[];
  placeholder?: string;
  onSelect?: (value: string) => void;
  onSearch?: (query: string) => void;
  /** Number of results returned for the current query (undefined = not yet searched). */
  resultCount?: number;
  /** Past search history used for "did you mean" and related searches. */
  searchHistory?: string[];
}

export default function SearchBar({
  suggestions,
  placeholder = 'Search...',
  onSelect,
  onSearch,
  resultCount,
  searchHistory = [],
}: SearchBarProps) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return suggestions;
    return suggestions.filter((s) => s.toLowerCase().includes(trimmed));
  }, [query, suggestions]);

  const related = useMemo(() => {
    if (!query.trim() || filtered.length === 0) return [];
    const allKnown = [...suggestions, ...searchHistory];
    return getRelatedSearches(query, allKnown);
  }, [query, filtered.length, suggestions, searchHistory]);

  const showNoResults =
    typeof resultCount === 'number' && resultCount === 0 && query.trim().length > 0;

  const handleChange = (value: string) => {
    setQuery(value);
    setIsOpen(true);
    onSearch?.(value);
  };

  const handleSelect = (value: string) => {
    setQuery(value);
    setIsOpen(false);
    onSelect?.(value);
  };

  return (
    <div className="relative w-full">
      <input
        type="search"
        role="combobox"
        aria-label="Search"
        aria-expanded={isOpen}
        aria-controls="search-suggestions"
        aria-autocomplete="list"
        value={query}
        placeholder={placeholder}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        className="w-full rounded border px-3 py-2"
      />

      {isOpen && filtered.length > 0 && (
        <ul
          id="search-suggestions"
          role="listbox"
          className="absolute z-10 mt-1 w-full rounded border bg-white shadow"
        >
          {filtered.map((suggestion) => (
            <li
              key={suggestion}
              role="option"
              aria-selected={suggestion === query}
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelect(suggestion);
              }}
              className="cursor-pointer px-3 py-2 hover:bg-gray-100"
            >
              {suggestion}
            </li>
          ))}
        </ul>
      )}

      {isOpen && filtered.length > 0 && related.length > 0 && (
        <div className="mt-2">
          <p className="text-sm font-medium text-gray-500">Related searches</p>
          <ul aria-label="Related searches" className="mt-1 space-y-1">
            {related.map((rel) => (
              <li key={rel}>
                <button
                  type="button"
                  className="text-sm text-blue-600 hover:underline"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(rel);
                  }}
                >
                  {rel}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showNoResults && (
        <div className="mt-2">
          <NoResultsState
            query={query}
            searchHistory={searchHistory}
            onSuggestionClick={(suggestion) => handleSelect(suggestion)}
          />
        </div>
      )}
    </div>
  );
}
