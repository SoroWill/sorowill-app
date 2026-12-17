import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@/lib/reminders/dispatch', () => ({
  dispatchDueReminders: vi.fn().mockResolvedValue({ sent: 0, skipped: 0, errors: [] }),
}));

import { GET } from './route';
import { dispatchDueReminders } from '@/lib/reminders/dispatch';

const mockDispatchDueReminders = vi.mocked(dispatchDueReminders);

describe('GET /api/reminders/dispatch', () => {
  const originalSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    mockDispatchDueReminders.mockReset();
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalSecret;
    }
  });

  it('rejects the request when CRON_SECRET is not configured', async () => {
    delete process.env.CRON_SECRET;

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
    });

    const response = await GET(request);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(mockDispatchDueReminders).not.toHaveBeenCalled();
  });

  it('rejects the request when the bearer token does not match', async () => {
    process.env.CRON_SECRET = 'super-secret';

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: 'Bearer wrong-token' },
    });

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(mockDispatchDueReminders).not.toHaveBeenCalled();
  });

  it('dispatches reminder emails when the bearer token matches', async () => {
    const secret = 'a'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 0, skipped: 0, errors: [] });

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(mockDispatchDueReminders).toHaveBeenCalledTimes(1);
  });

  it('warns when CRON_SECRET is shorter than the minimum length but still authenticates', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.CRON_SECRET = 'super-secret';
    mockDispatchDueReminders.mockResolvedValue({ sent: 0, skipped: 0, errors: [] });

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: 'Bearer super-secret' },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(mockDispatchDueReminders).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('does not warn when CRON_SECRET meets the minimum length', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const secret = 'b'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 0, skipped: 0, errors: [] });

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(mockDispatchDueReminders).toHaveBeenCalledTimes(1);
    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('deduplicates identical concurrent requests within the timing window', async () => {
    const secret = 'c'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 1, skipped: 0, errors: [] });

    const makeRequest = () =>
      new Request('http://localhost/api/reminders/dispatch', {
        method: 'GET',
        headers: { authorization: `Bearer ${secret}` },
      });

    const [first, second] = await Promise.all([GET(makeRequest()), GET(makeRequest())]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(mockDispatchDueReminders).toHaveBeenCalledTimes(1);
  });

  it('streams the dispatch result as chunks and completes the stream', async () => {
    const secret = 'd'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockResolvedValue({ sent: 2, skipped: 1, errors: [] });

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let done = false;

    while (!done) {
      const result = await reader.read();
      done = result.done;
      if (result.value) {
        text += decoder.decode(result.value, { stream: !done });
      }
    }

    expect(text).toContain('"sent":2');
    expect(text).toContain('"skipped":1');
  });

  it('recovers from a dispatch failure by emitting an error chunk', async () => {
    const secret = 'e'.repeat(32);
    process.env.CRON_SECRET = secret;
    mockDispatchDueReminders.mockRejectedValue(new Error('dispatch boom'));

    const request = new Request('http://localhost/api/reminders/dispatch', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let done = false;

    while (!done) {
      const result = await reader.read();
      done = result.done;
      if (result.value) {
        text += decoder.decode(result.value, { stream: !done });
      }
    }

    expect(text).toContain('dispatch boom');
  });
});
