import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from './route';

function createRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('GraphQL API', () => {
  it('exposes schema information on GET', async () => {
    const response = await GET();
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.schema.query).toHaveProperty('health');
    expect(json.schema.query).toHaveProperty('event');
    expect(json.schema.query).toHaveProperty('events');
  });

  it('executes a health query', async () => {
    const response = await POST(createRequest({ query: '{ health { status timestamp } }' }));
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.data.health.status).toBe('ok');
  });

  it('executes an events query with a limit', async () => {
    const response = await POST(createRequest({ query: '{ events(limit: 3) { id title status } }' }));
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.data.events).toHaveLength(3);
  });

  it('executes a single event query', async () => {
    const response = await POST(createRequest({ query: '{ event(id: "42") { id title } }' }));
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.data.event).toEqual({ id: '42', title: 'Event 42', status: 'scheduled' });
  });

  it('rejects queries exceeding maximum depth', async () => {
    const response = await POST(
      createRequest({ query: '{ events { items { nested { deeper { deepest { value } } } } } }' })
    );
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.errors[0].message).toContain('maximum depth');
  });

  it('rejects invalid JSON bodies', async () => {
    const request = new NextRequest('http://localhost/api/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not-json',
    });
    const response = await POST(request);
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.errors[0].message).toBe('Invalid JSON body');
  });
});
