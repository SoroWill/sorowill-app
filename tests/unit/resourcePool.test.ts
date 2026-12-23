import { describe, it, expect } from 'vitest';
import {
  allocate,
  allocatedUnits,
  availableUnits,
  createPool,
  poolUsage,
  rebalance,
  release,
  PoolError,
} from '@/lib/resourcePool';

describe('resource pool management (#1041)', () => {
  it('creates a pool with capacity and initial allocations', () => {
    const pool = createPool({
      id: 'p1',
      name: 'Compute',
      kind: 'compute',
      capacity: 100,
      allocations: [{ holder: 'a', units: 40 }],
    });

    expect(pool.capacity).toBe(100);
    expect(allocatedUnits(pool)).toBe(40);
    expect(availableUnits(pool)).toBe(60);
  });

  it('rejects invalid pool definitions', () => {
    expect(() => createPool({ id: '', name: 'x', kind: 'compute', capacity: 1 })).toThrow(PoolError);
    expect(() => createPool({ id: 'p', name: 'x', kind: 'compute', capacity: -1 })).toThrow(PoolError);
    expect(() => createPool({ id: 'p', name: 'x', kind: 'compute', capacity: 1.5 })).toThrow(PoolError);
  });

  it('allocates and releases units', () => {
    const pool = createPool({ id: 'p', name: 'Storage', kind: 'storage', capacity: 10 });

    allocate(pool, 'a', 4);
    allocate(pool, 'b', 6);
    expect(allocatedUnits(pool)).toBe(10);
    expect(availableUnits(pool)).toBe(0);

    release(pool, 'a', 4);
    expect(allocatedUnits(pool)).toBe(6);
    expect(pool.allocations.map((x) => x.holder)).toEqual(['b']);
  });

  it('refuses allocations beyond capacity', () => {
    const pool = createPool({ id: 'p', name: 'Bandwidth', kind: 'bandwidth', capacity: 5 });
    allocate(pool, 'a', 3);

    expect(() => allocate(pool, 'b', 3)).toThrow(PoolError);
    expect(allocatedUnits(pool)).toBe(3);
  });

  it('reports usage', () => {
    const pool = createPool({ id: 'p', name: 'Requests', kind: 'requests', capacity: 200 });
    allocate(pool, 'a', 50);

    expect(poolUsage(pool)).toEqual({
      capacity: 200,
      allocated: 50,
      available: 150,
      utilization: 0.25,
    });
  });

  it('rebalances proportionally to weights without changing the total', () => {
    const pool = createPool({
      id: 'p',
      name: 'Compute',
      kind: 'compute',
      capacity: 100,
      allocations: [
        { holder: 'a', units: 90, weight: 1 },
        { holder: 'b', units: 10, weight: 3 },
      ],
    });

    rebalance(pool);

    expect(allocatedUnits(pool)).toBe(100);
    expect(pool.allocations).toEqual([
      { holder: 'a', units: 25, weight: 1 },
      { holder: 'b', units: 75, weight: 3 },
    ]);
  });

  it('distributes rounding remainders to the largest fractions', () => {
    const pool = createPool({
      id: 'p',
      name: 'Compute',
      kind: 'compute',
      capacity: 10,
      allocations: [
        { holder: 'a', units: 5, weight: 1 },
        { holder: 'b', units: 5, weight: 1 },
        { holder: 'c', units: 0, weight: 1 },
      ],
    });

    rebalance(pool);

    expect(allocatedUnits(pool)).toBe(10);
    expect(pool.allocations.map((x) => x.units).sort()).toEqual([3, 3, 4]);
  });
});
