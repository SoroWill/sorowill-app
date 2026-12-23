import { describe, expect, it, vi } from 'vitest';

import { createAppProxy, ProxyAccessError } from '@/lib/proxyPattern';

interface Resource {
  value: number;
  read(): number;
}

function makeResource(): Resource {
  return { value: 42, read: () => 42 };
}

describe('app proxy pattern (#1065)', () => {
  it('creates a proxy without initializing the target', () => {
    const create = vi.fn(makeResource);
    const proxy = createAppProxy({ create });

    expect(create).not.toHaveBeenCalled();
    expect(proxy.isInitialized()).toBe(false);
  });

  it('initializes lazily on first resolve and reuses the instance', async () => {
    const create = vi.fn(makeResource);
    const proxy = createAppProxy({ create });

    const first = await proxy.resolve();
    const second = await proxy.resolve();

    expect(create).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(proxy.isInitialized()).toBe(true);
    expect(proxy.target.read()).toBe(42);
  });

  it('shares a single initialization across concurrent callers', async () => {
    const create = vi.fn(async () => makeResource());
    const proxy = createAppProxy({ create });

    const [a, b] = await Promise.all([proxy.resolve(), proxy.resolve()]);

    expect(create).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it('re-initializes after reset', async () => {
    const create = vi.fn(makeResource);
    const proxy = createAppProxy({ create });

    await proxy.resolve();
    proxy.reset();
    expect(proxy.isInitialized()).toBe(false);

    await proxy.resolve();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('denies access without the required permission and never initializes', async () => {
    const create = vi.fn(makeResource);
    const proxy = createAppProxy({ create, permission: 'will:update' });

    await expect(proxy.resolve({ roles: ['guardian'] })).rejects.toBeInstanceOf(ProxyAccessError);
    expect(create).not.toHaveBeenCalled();
    expect(proxy.isInitialized()).toBe(false);
  });

  it('allows access when the caller holds the required permission', async () => {
    const create = vi.fn(makeResource);
    const proxy = createAppProxy({ create, permission: 'will:update' });

    const resource = await proxy.resolve({ roles: ['owner'] });

    expect(resource.read()).toBe(42);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('supports a custom access predicate', async () => {
    const create = vi.fn(makeResource);
    const proxy = createAppProxy({
      create,
      canAccess: ({ address }) => address === 'GALLOWED',
    });

    await expect(proxy.resolve({ roles: [], address: 'GOTHER' })).rejects.toBeInstanceOf(
      ProxyAccessError,
    );
    await expect(proxy.resolve({ roles: [], address: 'GALLOWED' })).resolves.toBeDefined();
  });

  it('guards direct target access before initialization', () => {
    const proxy = createAppProxy({ create: makeResource });

    expect(() => proxy.target).toThrow(ProxyAccessError);
  });
});
