import { describe, it, expect } from 'vitest';
import { GET, detectCompressionFormat, selectCompressionLevel } from './route';

describe('GET /api/public/v1/status', () => {
  it('advertises compression support via the Vary header for Accept-Encoding negotiation', async () => {
    const request = new Request('http://localhost/api/public/v1/status', {
      headers: { 'accept-encoding': 'br, gzip' },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    const vary = response.headers.get('vary') ?? '';
    expect(vary.toLowerCase()).toContain('accept-encoding');
  });

  it('prefers brotli over gzip when both are advertised', () => {
    expect(detectCompressionFormat('br, gzip')).toBe('br');
  });

  it('falls back to identity when no encoding is advertised', () => {
    expect(detectCompressionFormat(undefined)).toBe('identity');
  });

  it('selects a compression level per format', () => {
    expect(selectCompressionLevel('br')).toBe(4);
    expect(selectCompressionLevel('gzip')).toBe(6);
    expect(selectCompressionLevel('identity')).toBe(0);
  });
});
