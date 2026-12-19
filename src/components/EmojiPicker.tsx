'use client';

import { useMemo, useState } from 'react';

export type EmojiCategory = 'all' | 'smileys' | 'gestures' | 'hearts' | 'objects' | 'symbols';

export interface EmojiItem {
  emoji: string;
  name: string;
  category: Exclude<EmojiCategory, 'all'>;
  keywords: string[];
}

export interface EmojiPickerProps {
  /** Called when an emoji is selected. */
  onSelect?: (emoji: string) => void;
  /** Optional initial recent emojis. */
  initialRecent?: string[];
  /** Maximum number of recent emojis to keep. */
  maxRecent?: number;
  /** localStorage key used to persist recent emojis. */
  storageKey?: string;
  className?: string;
}

const DEFAULT_STORAGE_KEY = 'sorowill_recent_emojis';

export const EMOJI_CATEGORIES: { id: EmojiCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'smileys', label: 'Smileys' },
  { id: 'gestures', label: 'Gestures' },
  { id: 'hearts', label: 'Hearts' },
  { id: 'objects', label: 'Objects' },
  { id: 'symbols', label: 'Symbols' },
];

export const EMOJI_LIST: EmojiItem[] = [
  { emoji: '😀', name: 'Grinning Face', category: 'smileys', keywords: ['happy', 'smile', 'joy'] },
  { emoji: '😊', name: 'Smiling Face', category: 'smileys', keywords: ['blush', 'warm', 'smile'] },
  { emoji: '🎉', name: 'Party Popper', category: 'objects', keywords: ['celebrate', 'party', 'congrats'] },
  { emoji: '🚀', name: 'Rocket', category: 'objects', keywords: ['launch', 'fast', 'space'] },
  { emoji: '👍', name: 'Thumbs Up', category: 'gestures', keywords: ['approve', 'ok', 'yes', 'like'] },
  { emoji: '🙏', name: 'Folded Hands', category: 'gestures', keywords: ['thanks', 'please', 'pray'] },
  { emoji: '👋', name: 'Waving Hand', category: 'gestures', keywords: ['hello', 'hi', 'bye'] },
  { emoji: '👏', name: 'Clapping Hands', category: 'gestures', keywords: ['applause', 'bravo'] },
  { emoji: '❤️', name: 'Red Heart', category: 'hearts', keywords: ['love', 'heart', 'like'] },
  { emoji: '💜', name: 'Purple Heart', category: 'hearts', keywords: ['love', 'sorowill', 'heart'] },
  { emoji: '💙', name: 'Blue Heart', category: 'hearts', keywords: ['love', 'trust', 'heart'] },
  { emoji: '✨', name: 'Sparkles', category: 'symbols', keywords: ['magic', 'shine', 'star'] },
  { emoji: '🔥', name: 'Fire', category: 'symbols', keywords: ['hot', 'lit', 'flame'] },
  { emoji: '✅', name: 'Check Mark', category: 'symbols', keywords: ['done', 'verified', 'success'] },
  { emoji: '🔒', name: 'Locked', category: 'objects', keywords: ['security', 'lock', 'safe'] },
  { emoji: '📜', name: 'Scroll', category: 'objects', keywords: ['will', 'document', 'contract'] },
  { emoji: '😎', name: 'Smiling Face with Sunglasses', category: 'smileys', keywords: ['cool', 'chill'] },
  { emoji: '🤔', name: 'Thinking Face', category: 'smileys', keywords: ['think', 'hmm', 'question'] },
];

function readRecentEmojis(storageKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function writeRecentEmojis(storageKey: string, emojis: string[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(emojis));
  } catch {
    // Ignore storage write errors in restricted environments.
  }
}

/**
 * Emoji selection component with search, category filtering, and recent emoji history.
 */
export function EmojiPicker({
  onSelect,
  initialRecent,
  maxRecent = 8,
  storageKey = DEFAULT_STORAGE_KEY,
  className = '',
}: EmojiPickerProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<EmojiCategory>('all');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => {
    if (initialRecent) return initialRecent.slice(0, maxRecent);
    if (typeof window !== 'undefined') return readRecentEmojis(storageKey).slice(0, maxRecent);
    return [];
  });

  const filteredEmojis = useMemo(() => {
    const query = search.trim().toLowerCase();
    return EMOJI_LIST.filter((item) => {
      if (category !== 'all' && item.category !== category) {
        return false;
      }
      if (!query) return true;
      return (
        item.name.toLowerCase().includes(query) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(query)) ||
        item.emoji.includes(query)
      );
    });
  }, [search, category]);

  const handleSelect = (emoji: string) => {
    const updated = [emoji, ...recentEmojis.filter((item) => item !== emoji)].slice(0, maxRecent);
    setRecentEmojis(updated);
    writeRecentEmojis(storageKey, updated);
    onSelect?.(emoji);
  };

  return (
    <div
      className={`w-full max-w-sm rounded-xl border border-black/10 bg-white p-3 text-slate-900 shadow-sm dark:border-white/15 dark:bg-slate-900 dark:text-slate-100 ${className}`}
      data-testid="emoji-picker"
    >
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search emojis..."
        aria-label="Search emojis"
        className="mb-3 w-full rounded-lg border border-black/15 bg-slate-50 px-3 py-1.5 text-sm focus:border-will-purple focus:outline-none dark:border-white/15 dark:bg-slate-800"
      />

      <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="Emoji categories">
        {EMOJI_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={category === cat.id}
            onClick={() => setCategory(cat.id)}
            className={`rounded-md px-2 py-1 text-xs font-medium transition ${
              category === cat.id
                ? 'bg-will-purple text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {recentEmojis.length > 0 && !search.trim() && (
        <div className="mb-3" data-testid="recent-emojis-section">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Recent
          </p>
          <div className="flex flex-wrap gap-1.5">
            {recentEmojis.map((emoji) => (
              <button
                key={`recent-${emoji}`}
                type="button"
                onClick={() => handleSelect(emoji)}
                aria-label={`Recent emoji ${emoji}`}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-black/10 text-lg hover:bg-slate-100 dark:border-white/10 dark:hover:bg-slate-800"
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}

      {filteredEmojis.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
          No emojis found.
        </p>
      ) : (
        <div className="grid grid-cols-6 gap-1.5" role="grid" aria-label="Emoji list">
          {filteredEmojis.map((item) => (
            <button
              key={item.emoji}
              type="button"
              onClick={() => handleSelect(item.emoji)}
              aria-label={item.name}
              title={item.name}
              className="flex h-9 w-full items-center justify-center rounded-md text-xl transition hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {item.emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
