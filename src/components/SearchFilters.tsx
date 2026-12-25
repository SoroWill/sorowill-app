"use client";

export interface SearchFilterValues {
  category?: string;
  status?: string;
  date?: string;
}

export const EMPTY_SEARCH_FILTERS: SearchFilterValues = {};

export interface SearchFiltersProps {
  filters: SearchFilterValues;
  categories?: string[];
  statuses?: string[];
  onChange: (patch: Partial<SearchFilterValues>) => void;
  onClear?: () => void;
}

const DEFAULT_CATEGORIES = ["all", "news", "docs", "blog", "guide"];
const DEFAULT_STATUSES = ["all", "active", "draft", "archived"];

export function SearchFilters({
  filters,
  categories = DEFAULT_CATEGORIES,
  statuses = DEFAULT_STATUSES,
  onChange,
  onClear,
}: SearchFiltersProps) {
  const hasActiveFilters = Boolean(filters.category) || Boolean(filters.status) || Boolean(filters.date);

  return (
    <div className="search-filters" role="group" aria-label="Search filters">
      <div className="search-filters__field">
        <label htmlFor="filter-category">Category</label>
        <select
          id="filter-category"
          value={filters.category ?? ""}
          onChange={(e) =>
            onChange({ category: e.target.value === "all" ? "" : e.target.value })
          }
        >
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
      </div>

      <div className="search-filters__field">
        <label htmlFor="filter-status">Status</label>
        <select
          id="filter-status"
          value={filters.status ?? ""}
          onChange={(e) =>
            onChange({ status: e.target.value === "all" ? "" : e.target.value })
          }
        >
          {statuses.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
      </div>

      <div className="search-filters__field">
        <label htmlFor="filter-date">Date</label>
        <input
          id="filter-date"
          type="date"
          value={filters.date ?? ""}
          onChange={(e) => onChange({ date: e.target.value })}
        />
      </div>

      <button
        type="button"
        className="search-filters__clear"
        onClick={onClear}
        disabled={!hasActiveFilters}
      >
        Clear filters
      </button>
    </div>
  );
}

export default SearchFilters;
