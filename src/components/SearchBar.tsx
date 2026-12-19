import { useMemo, useState } from 'react';

export interface SearchBarProps {
  suggestions: string[];
  placeholder?: string;
  onSelect?: (value: string) => void;
  onSearch?: (query: string) => void;
}

export default function SearchBar({
  suggestions,
  placeholder = 'Search...',
  onSelect,
  onSearch,
}: SearchBarProps) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return suggestions;
    return suggestions.filter((s) => s.toLowerCase().includes(trimmed));
  }, [query, suggestions]);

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
    </div>
  );
}
