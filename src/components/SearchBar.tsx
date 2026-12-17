"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

export interface SearchFilters {
  category?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface SearchResult {
  id: string;
  title: string;
  category?: string;
  status?: string;
  date?: string;
}

export interface SearchBarProps {
  onSearch?: (query: string, filters: SearchFilters) => void;
  results?: SearchResult[];
  categories?: string[];
  statuses?: string[];
  placeholder?: string;
}

const EMPTY_FILTERS: SearchFilters = {};

export function applyFilters(
  results: SearchResult[],
  filters: SearchFilters
): SearchResult[] {
  return results.filter((result) => {
    if (filters.category && result.category !== filters.category) {
      return false;
    }
    if (filters.status && result.status !== filters.status) {
      return false;
    }
    if (filters.dateFrom && (!result.date || result.date < filters.dateFrom)) {
      return false;
    }
    if (filters.dateTo && (!result.date || result.date > filters.dateTo)) {
      return false;
    }
    return true;
  });
}

export function hasActiveFilters(filters: SearchFilters): boolean {
  return Boolean(
    filters.category || filters.status || filters.dateFrom || filters.dateTo
  );
}

export default function SearchBar({
  onSearch,
  results = [],
  categories = [],
  statuses = [],
  placeholder = "Search...",
}: SearchBarProps) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<SearchFilters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);

  const filteredResults = useMemo(
    () => applyFilters(results, filters),
    [results, filters]
  );

  useEffect(() => {
    onSearch?.(query, filters);
  }, [query, filters, onSearch]);

  const updateFilter = useCallback(
    (key: keyof SearchFilters, value: string) => {
      setFilters((prev) => ({ ...prev, [key]: value || undefined }));
    },
    []
  );

  const clearFilters = useCallback(() => {
    setFilters(EMPTY_FILTERS);
  }, []);

  const active = hasActiveFilters(filters);

  return (
    <div className="search-bar">
      <div className="search-bar__input-row">
        <input
          type="search"
          value={query}
          placeholder={placeholder}
          aria-label="Search"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          aria-expanded={showFilters}
          onClick={() => setShowFilters((prev) => !prev)}
        >
          Filters{active ? " (active)" : ""}
        </button>
      </div>

      {showFilters && (
        <div className="search-bar__filters" role="group" aria-label="Search filters">
          <label>
            Category
            <select
              value={filters.category ?? ""}
              onChange={(e) => updateFilter("category", e.target.value)}
            >
              <option value="">All</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>

          <label>
            Status
            <select
              value={filters.status ?? ""}
              onChange={(e) => updateFilter("status", e.target.value)}
            >
              <option value="">All</option>
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>

          <label>
            From
            <input
              type="date"
              value={filters.dateFrom ?? ""}
              onChange={(e) => updateFilter("dateFrom", e.target.value)}
            />
          </label>

          <label>
            To
            <input
              type="date"
              value={filters.dateTo ?? ""}
              onChange={(e) => updateFilter("dateTo", e.target.value)}
            />
          </label>

          <button
            type="button"
            onClick={clearFilters}
            disabled={!active}
          >
            Clear filters
          </button>
        </div>
      )}

      {results.length > 0 && (
        <ul className="search-bar__results">
          {filteredResults.map((result) => (
            <li key={result.id}>{result.title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
