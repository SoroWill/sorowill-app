import { describe, expect, it } from 'vitest';
import { searchDocuments, type SearchDocument } from '@/lib/search';

const docs: SearchDocument[] = [
  {
    id: '1',
    title: 'Family trust will',
    content: 'A trust for the family estate',
    category: 'wills',
    status: 'active',
    updatedAt: '2026-06-01T00:00:00.000Z',
  },
  {
    id: '2',
    title: 'Guardian guide',
    content: 'How to pick a guardian for your will',
    category: 'docs',
    status: 'draft',
    updatedAt: '2026-01-15T00:00:00.000Z',
  },
  {
    id: '3',
    title: 'Trust checklist',
    content: 'Checklist for trust setup',
    category: 'docs',
    status: 'active',
    updatedAt: '2026-09-10T00:00:00.000Z',
  },
];

describe('searchDocuments', () => {
  it('ranks documents by relevance', () => {
    // BM25 length-normalizes: doc 3's shorter title+content concentrates the
    // "trust" matches more densely than doc 1's, so it ranks first.
    const results = searchDocuments(docs, 'trust');
    expect(results.map((r) => r.id)).toEqual(['3', '1']);
    expect(results[0].score).toBeGreaterThanOrEqual(results[1].score);
  });

  it('returns no results for an empty query', () => {
    expect(searchDocuments(docs, '   ')).toEqual([]);
  });

  it('filters by category and status', () => {
    const results = searchDocuments(docs, 'trust', { category: 'docs', status: 'active' });
    expect(results.map((r) => r.id)).toEqual(['3']);
  });

  it('filters by updatedAt range', () => {
    const results = searchDocuments(docs, 'trust', {
      from: '2026-05-01T00:00:00.000Z',
      to: '2026-12-31T00:00:00.000Z',
    });
    expect(results.map((r) => r.id)).toEqual(['3', '1']);
  });

  it('applies limit and offset pagination', () => {
    const results = searchDocuments(docs, 'trust', { limit: 1, offset: 1 });
    expect(results.map((r) => r.id)).toEqual(['1']);
  });
});
