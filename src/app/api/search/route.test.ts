import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSearch = vi.fn();

vi.mock('@/lib/search', () => ({
  search: (...args: unknown[]) => mockSearch(...args),
}));

import { GET } from './route';

describe('GET /api/search', () => {
  beforeEach(() => {
    mockSearch.mockReset();
  });

  it('returns ranked results for a query', async () => {
    mockSearch.mockResolvedValue([
      { id: '1', title: 'Full-text search', score: 0.9 },
      { id: '2', title: 'Search indexing', score: 0.5 },
    ]);

    const req = new Request('http://localhost/api/search?q=search');
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockSearch).toHaveBeenCalledWith('search', expect.any(Object));
    expect(body.results).toHaveLength(2);
    expect(body.results[0].score).toBeGreaterThanOrEqual(body.results[1].score);
  });

  it('parses query parameters including limit and offset', async () => {
    mockSearch.mockResolvedValue([]);

    const req = new Request('http://localhost/api/search?q=hello+world&limit=5&offset=10');
    await GET(req);

    expect(mockSearch).toHaveBeenCalledWith(
      'hello world',
      expect.objectContaining({ limit: 5, offset: 10 }),
    );
  });

  it('passes filter parameters through to the search layer', async () => {
    mockSearch.mockResolvedValue([]);

    const req = new Request(
      'http://localhost/api/search?q=trust&category=docs&status=active&from=2026-01-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z',
    );
    await GET(req);

    expect(mockSearch).toHaveBeenCalledWith(
      'trust',
      expect.objectContaining({
        category: 'docs',
        status: 'active',
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-12-31T00:00:00.000Z',
      }),
    );
  });

  it('returns 400 when query is missing', async () => {
    const req = new Request('http://localhost/api/search');
    const res = await GET(req);

    expect(res.status).toBe(400);
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('returns 400 when query is empty or whitespace', async () => {
    const req = new Request('http://localhost/api/search?q=%20%20');
    const res = await GET(req);

    expect(res.status).toBe(400);
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('returns 500 when search throws', async () => {
    mockSearch.mockRejectedValue(new Error('index unavailable'));

    const req = new Request('http://localhost/api/search?q=search');
    const res = await GET(req);

    expect(res.status).toBe(500);
  });
});
