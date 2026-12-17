"use client";

import { useEffect, useRef, useState } from "react";

const HISTORY_STORAGE_KEY = "search-history";
const MAX_HISTORY_ITEMS = 10;

function readHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeHistory(items: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage failures (e.g. private mode or quota exceeded).
  }
}

export interface SearchBarProps {
  onSearch?: (query: string) => void;
  placeholder?: string;
}

export default function SearchBar({
  onSearch,
  placeholder = "Search...",
}: SearchBarProps) {
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setHistory(readHistory());
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setShowHistory(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function persistHistory(next: string[]) {
    setHistory(next);
    writeHistory(next);
  }

  function addToHistory(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    const next = [
      trimmed,
      ...history.filter((item) => item !== trimmed),
    ].slice(0, MAX_HISTORY_ITEMS);
    persistHistory(next);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    addToHistory(trimmed);
    setShowHistory(false);
    onSearch?.(trimmed);
  }

  function handleReuse(item: string) {
    setQuery(item);
    setShowHistory(false);
    onSearch?.(item);
  }

  function handleClearHistory() {
    persistHistory([]);
    setShowHistory(false);
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <form onSubmit={handleSubmit} className="flex w-full items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setShowHistory(true)}
          placeholder={placeholder}
          aria-label="Search"
          className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
        />
        <button
          type="submit"
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          Search
        </button>
      </form>

      {showHistory && history.length > 0 && (
        <div className="absolute z-10 mt-1 w-full rounded-md border border-gray-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
            <span className="text-xs font-semibold uppercase text-gray-500">
              Recent searches
            </span>
            <button
              type="button"
              onClick={handleClearHistory}
              className="text-xs text-blue-600 hover:underline"
            >
              Clear history
            </button>
          </div>
          <ul className="max-h-60 overflow-y-auto">
            {history.map((item) => (
              <li key={item}>
                <button
                  type="button"
                  onClick={() => handleReuse(item)}
                  className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
                >
                  {item}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
