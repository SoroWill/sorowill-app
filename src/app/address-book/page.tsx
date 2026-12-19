"use client";

import { useEffect, useMemo, useState } from "react";

export type SavedSearch = {
  id: string;
  name: string;
  query: string;
  createdAt: string;
};

const STORAGE_KEY = "address-book:saved-searches";

function readSavedSearches(): SavedSearch[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedSearch[]) : [];
  } catch {
    return [];
  }
}

function writeSavedSearches(searches: SavedSearch[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(searches));
  } catch {
    // ignore storage failures
  }
}

export function encodeSavedSearch(search: SavedSearch): string {
  const payload = JSON.stringify({ name: search.name, query: search.query });
  return typeof window === "undefined"
    ? Buffer.from(payload).toString("base64url")
    : window.btoa(unescape(encodeURIComponent(payload))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeSavedSearch(token: string): { name: string; query: string } | null {
  try {
    const normalized = token.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const payload =
      typeof window === "undefined"
        ? Buffer.from(padded, "base64").toString("utf8")
        : decodeURIComponent(escape(window.atob(padded)));
    const parsed = JSON.parse(payload);
    if (typeof parsed?.name === "string" && typeof parsed?.query === "string") {
      return { name: parsed.name, query: parsed.query };
    }
    return null;
  } catch {
    return null;
  }
}

export default function AddressBookPage() {
  const [query, setQuery] = useState("");
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [searchName, setSearchName] = useState("");
  const [shareToken, setShareToken] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    setSavedSearches(readSavedSearches());
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const shared = params.get("search");
      if (shared) {
        const decoded = decodeSavedSearch(shared);
        if (decoded) {
          setQuery(decoded.query);
          setSearchName(decoded.name);
          setStatus(`Loaded shared search: ${decoded.name}`);
        }
      }
    }
  }, []);

  const persist = (next: SavedSearch[]) => {
    setSavedSearches(next);
    writeSavedSearches(next);
  };

  const handleSave = () => {
    const trimmedQuery = query.trim();
    const trimmedName = searchName.trim() || trimmedQuery;
    if (!trimmedQuery) {
      setStatus("Enter a search query before saving.");
      return;
    }
    const existing = savedSearches.find(
      (item) => item.name.toLowerCase() === trimmedName.toLowerCase() && item.query === trimmedQuery
    );
    if (existing) {
      setStatus(`Search "${existing.name}" is already saved.`);
      return;
    }
    const next: SavedSearch[] = [
      ...savedSearches,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: trimmedName,
        query: trimmedQuery,
        createdAt: new Date().toISOString(),
      },
    ];
    persist(next);
    setStatus(`Saved search "${trimmedName}".`);
  };

  const handleLoad = (search: SavedSearch) => {
    setQuery(search.query);
    setSearchName(search.name);
    setStatus(`Loaded search "${search.name}".`);
  };

  const handleShare = async (search: SavedSearch) => {
    const token = encodeSavedSearch(search);
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}${window.location.pathname}?search=${token}`
        : `?search=${token}`;
    setShareToken(url);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setStatus(`Share link copied for "${search.name}".`);
      } else {
        setStatus(`Share link ready for "${search.name}".`);
      }
    } catch {
      setStatus(`Share link ready for "${search.name}".`);
    }
  };

  const handleDelete = (id: string) => {
    persist(savedSearches.filter((item) => item.id !== id));
  };

  const sortedSearches = useMemo(
    () => [...savedSearches].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [savedSearches]
  );

  return (
    <main className="mx-auto max-w-3xl p-6">
      <h1 className="mb-4 text-2xl font-semibold">Address Book</h1>

      <section className="mb-6 space-y-3">
        <label className="block text-sm font-medium" htmlFor="address-search">
          Search contacts
        </label>
        <input
          id="address-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Name, email, or company"
          className="w-full rounded border px-3 py-2"
        />
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={searchName}
            onChange={(event) => setSearchName(event.target.value)}
            placeholder="Search name (optional)"
            className="flex-1 rounded border px-3 py-2"
          />
          <button type="button" onClick={handleSave} className="rounded bg-blue-600 px-4 py-2 text-white">
            Save search
          </button>
        </div>
        {status ? <p className="text-sm text-gray-600">{status}</p> : null}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-medium">Saved searches</h2>
        {sortedSearches.length === 0 ? (
          <p className="text-sm text-gray-500">No saved searches yet.</p>
        ) : (
          <ul className="space-y-2">
            {sortedSearches.map((search) => (
              <li key={search.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3">
                <div>
                  <p className="font-medium">{search.name}</p>
                  <p className="text-sm text-gray-500">{search.query}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => handleLoad(search)} className="rounded border px-3 py-1">
                    Load
                  </button>
                  <button type="button" onClick={() => handleShare(search)} className="rounded border px-3 py-1">
                    Share
                  </button>
                  <button type="button" onClick={() => handleDelete(search.id)} className="rounded border px-3 py-1">
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {shareToken ? (
          <div className="mt-3 rounded border bg-gray-50 p-3 text-sm break-all">
            <span className="font-medium">Share link: </span>
            {shareToken}
          </div>
        ) : null}
      </section>
    </main>
  );
}
