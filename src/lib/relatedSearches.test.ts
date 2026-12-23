import { describe, it, expect } from 'vitest';
import { getRelatedSearches } from './relatedSearches';

describe('getRelatedSearches', () => {
  it('finds related queries by shared tokens', () => {
    const allQueries = ['estate planning tips', 'planning a will', 'car insurance', 'estate tax'];
    const result = getRelatedSearches('estate planning', allQueries);
    expect(result).toContain('estate planning tips');
    expect(result).toContain('planning a will');
    expect(result).toContain('estate tax');
  });

  it('ranks results by relevance score (most shared tokens first)', () => {
    const allQueries = [
      'estate planning tips',   // shares 2 tokens with "estate planning"
      'estate tax',             // shares 1 token
      'car insurance',          // shares 0 tokens
    ];
    const result = getRelatedSearches('estate planning', allQueries);
    expect(result[0]).toBe('estate planning tips');
    expect(result[1]).toBe('estate tax');
    expect(result).not.toContain('car insurance');
  });

  it('returns an empty array when no related queries are found', () => {
    const allQueries = ['car insurance', 'home loans', 'travel tips'];
    const result = getRelatedSearches('estate planning', allQueries);
    expect(result).toEqual([]);
  });

  it('excludes the query itself from results', () => {
    const allQueries = ['estate planning', 'estate planning tips'];
    const result = getRelatedSearches('estate planning', allQueries);
    expect(result).not.toContain('estate planning');
    expect(result).toContain('estate planning tips');
  });

  it('returns at most topN results', () => {
    const allQueries = [
      'will trust',
      'will trust estate',
      'will trust estate planning',
      'will estate planning tips',
      'will planning advice',
      'will planning guide',
    ];
    const result = getRelatedSearches('will planning', allQueries, 3);
    expect(result.length).toBeLessThanOrEqual(3);
  });

  it('returns an empty array for an empty query', () => {
    const allQueries = ['estate planning', 'car insurance'];
    expect(getRelatedSearches('', allQueries)).toEqual([]);
  });

  it('handles substring overlap as a secondary signal', () => {
    const allQueries = ['planning', 'estate planning tips'];
    const result = getRelatedSearches('estate planning', allQueries);
    // "estate planning tips" shares more tokens, should rank first
    expect(result[0]).toBe('estate planning tips');
    expect(result).toContain('planning');
  });
});
