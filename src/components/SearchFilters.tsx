"use client";

import { useState } from "react";

export interface SearchFilterValues {
  category: string;
  status: string;
  dateFrom: string;
  dateTo: string;
}

export const EMPTY_SEARCH_FILTERS: SearchFilterValues = {
  category: "",
  status: "",
  dateFrom: "",
  dateTo: "",
};

export interface SearchFiltersProps {
  values: SearchFilterValues;
  categories?: string[];
  statuses?: string[];
  onChange: (values: SearchFilterValues) => void;
  onClear?: () => void;
}

const DEFAULT_CATEGORIES = ["All", "News", "Docs", "Blog", "Guide"];
const DEFAULT_STATUSES = ["All", "Published", "Draft", "Archived"];

export default function SearchFilters({
  values,
  categories = DEFAULT_CATEGORIES,
  statuses = DEFAULT_STATUSES,
  onChange,
  onClear,
}: SearchFiltersProps) {
  const [local, setLocal] = useState<SearchFilterValues>(values);

  const update = (patch: Partial<SearchFilterValues>) => {
    const next = { ...local, ...patch };
    setLocal(next);
    onChange(next);
  };

  const hasActiveFilters =
    Boolean(local.category) ||
    Boolean(local.status) ||
    Boolean(local.dateFrom) ||
    Boolean(local.dateTo);

  const handleClear = () => {
    setLocal(EMPTY_SEARCH_FILTERS);
    onChange(EMPTY_SEARCH_FILTERS);
    onClear?.();
  };

  return (
    <div className="search-filters" role="group" aria-label="Search filters">
      <div className="search-filters__field">
        <label htmlFor="filter-category">Category</label>
        <select
          id="filter-category"
          value={local.category}
          onChange={(e) =>
            update({ category: e.target.value === "All" ? "" : e.target.value })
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
          value={local.status}
          onChange={(e) =>
            update({ status: e.target.value === "All" ? "" : e.target.value })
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
        <label htmlFor="filter-date-from">From</label>
        <input
          id="filter-date-from"
          type="date"
          value={local.dateFrom}
          onChange={(e) => update({ dateFrom: e.target.value })}
        />
      </div>

      <div className="search-filters__field">
        <label htmlFor="filter-date-to">To</label>
        <input
          id="filter-date-to"
          type="date"
          value={local.dateTo}
          onChange={(e) => update({ dateTo: e.target.value })}
        />
      </div>

      <button
        type="button"
        className="search-filters__clear"
        onClick={handleClear}
        disabled={!hasActiveFilters}
      >
        Clear filters
      </button>
    </div>
  );
}
