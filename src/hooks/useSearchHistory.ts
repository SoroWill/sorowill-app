import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'search-history';
const MAX_HISTORY_ITEMS = 10;

function readHistory(): string[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeHistory(history: string[]): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
  } catch {
    // Ignore storage failures (e.g. quota exceeded or disabled storage).
  }
}

export function useSearchHistory() {
  const [history, setHistory] = useState<string[]>([]);

  useEffect(() => {
    setHistory(readHistory());
  }, []);

  const addSearch = useCallback((query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }

    setHistory((prev) => {
      const next = [trimmed, ...prev.filter((item) => item !== trimmed)].slice(
        0,
        MAX_HISTORY_ITEMS
      );
      writeHistory(next);
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    writeHistory([]);
  }, []);

  const reuseSearch = useCallback((query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      return '';
    }

    addSearch(trimmed);
    return trimmed;
  }, [addSearch]);

  return { history, addSearch, clearHistory, reuseSearch };
}
