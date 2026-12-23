import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getAISuggestions, buildPrompt, suggestionsCache } from './aiSuggestions';

beforeEach(() => {
  suggestionsCache.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildPrompt', () => {
  it('returns the correct prompt string', () => {
    expect(buildPrompt('estate planning')).toBe(
      'Suggest 5 search queries related to: estate planning',
    );
  });

  it('includes the query verbatim in the prompt', () => {
    const query = 'how to write a will';
    expect(buildPrompt(query)).toContain(query);
  });
});

describe('getAISuggestions', () => {
  it('returns the cached result on a cache hit', async () => {
    const cache = new Map<string, string[]>();
    cache.set('estate planning', ['estate tax', 'trust fund', 'will writing']);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await getAISuggestions('estate planning', cache);

    expect(result).toEqual(['estate tax', 'trust fund', 'will writing']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('normalizes the cache key (trims and lowercases)', async () => {
    const cache = new Map<string, string[]>();
    cache.set('estate planning', ['estate tax']);

    const result = await getAISuggestions('  Estate Planning  ', cache);
    expect(result).toEqual(['estate tax']);
  });

  it('calls fetch on a cache miss and stores the result', async () => {
    const cache = new Map<string, string[]>();
    const mockSuggestions = ['trust fund', 'estate tax', 'will writing'];

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ suggestions: mockSuggestions }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await getAISuggestions('estate', cache);

    expect(result).toEqual(mockSuggestions);
    expect(cache.get('estate')).toEqual(mockSuggestions);
  });

  it('calls fetch with the correct request body', async () => {
    const cache = new Map<string, string[]>();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ suggestions: [] }), { status: 200 }),
    );

    await getAISuggestions('trust', cache);

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/ai-suggestions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ query: 'trust' }),
      }),
    );
  });

  it('returns an empty array when the fetch fails', async () => {
    const cache = new Map<string, string[]>();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, { status: 500 }),
    );

    const result = await getAISuggestions('xyz', cache);
    expect(result).toEqual([]);
  });

  it('filters out non-string values from the response', async () => {
    const cache = new Map<string, string[]>();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ suggestions: ['valid', 42, null, 'also valid'] }),
        { status: 200 },
      ),
    );

    const result = await getAISuggestions('test', cache);
    expect(result).toEqual(['valid', 'also valid']);
  });
});
