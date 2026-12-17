import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, publishEvent, resetEventBuffer } from './route';

async function readStream(response: Response, maxChunks = 3): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let result = '';
  for (let i = 0; i < maxChunks; i++) {
    const { value, done } = await reader.read();
    if (done) break;
    result += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  return result;
}

describe('GET /api/events (SSE)', () => {
  beforeEach(() => {
    resetEventBuffer();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns text/event-stream with no-cache headers', async () => {
    const request = new NextRequest('http://localhost/api/events');
    const response = await GET(request);

    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    expect(response.headers.get('Cache-Control')).toContain('no-cache');
    expect(response.headers.get('Connection')).toBe('keep-alive');
  });

  it('streams a retry directive and buffered events', async () => {
    publishEvent({ event: 'update', data: 'hello' });

    const request = new NextRequest('http://localhost/api/events');
    const response = await GET(request);
    const body = await readStream(response, 2);

    expect(body).toContain('retry: 3000');
    expect(body).toContain('id: 1');
    expect(body).toContain('event: update');
    expect(body).toContain('data: hello');
  });

  it('replays only events after Last-Event-ID on reconnection', async () => {
    publishEvent({ event: 'update', data: 'first' });
    publishEvent({ event: 'update', data: 'second' });

    const request = new NextRequest('http://localhost/api/events', {
      headers: { 'Last-Event-ID': '1' },
    });
    const response = await GET(request);
    const body = await readStream(response, 2);

    expect(body).not.toContain('data: first');
    expect(body).toContain('id: 2');
    expect(body).toContain('data: second');
  });

  it('sends heartbeat comments to keep the connection alive', async () => {
    const request = new NextRequest('http://localhost/api/events');
    const response = await GET(request);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();

    await reader.read(); // retry directive
    vi.advanceTimersByTime(15_000);
    const { value } = await reader.read();
    const chunk = decoder.decode(value);

    expect(chunk).toContain(': heartbeat');
    await reader.cancel();
  });
});
