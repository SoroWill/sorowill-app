/**
 * App resource pool management (#1041): pool creation, resource allocation
 * and rebalancing.
 *
 * A pool owns a fixed `capacity` of a single resource kind and hands out
 * `allocations` to named holders. Allocations never exceed capacity, and
 * rebalancing moves units between holders without changing the total.
 */

export type PoolResourceKind = 'compute' | 'storage' | 'bandwidth' | 'requests';

export interface PoolAllocation {
  /** Holder identifier (account, will id, service name, ...). */
  holder: string;
  /** Units currently allocated to the holder. */
  units: number;
  /** Relative weight used when rebalancing; defaults to 1. */
  weight?: number;
}

export interface ResourcePool {
  id: string;
  name: string;
  kind: PoolResourceKind;
  /** Total units the pool can hand out. */
  capacity: number;
  allocations: PoolAllocation[];
}

export interface PoolUsage {
  capacity: number;
  allocated: number;
  available: number;
  /** Allocated / capacity, 0 when capacity is 0. */
  utilization: number;
}

export class PoolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PoolError';
  }
}

export interface CreatePoolInput {
  id: string;
  name: string;
  kind: PoolResourceKind;
  capacity: number;
  allocations?: PoolAllocation[];
}

/** Creates a pool, validating capacity and any initial allocations. */
export function createPool(input: CreatePoolInput): ResourcePool {
  if (!input.id.trim()) throw new PoolError('Pool id is required');
  if (!input.name.trim()) throw new PoolError('Pool name is required');
  if (!Number.isInteger(input.capacity) || input.capacity < 0) {
    throw new PoolError('Pool capacity must be a non-negative integer');
  }
  const pool: ResourcePool = {
    id: input.id,
    name: input.name,
    kind: input.kind,
    capacity: input.capacity,
    allocations: [],
  };
  for (const allocation of input.allocations ?? []) {
    allocate(pool, allocation.holder, allocation.units, allocation.weight);
  }
  return pool;
}

/** Total units currently allocated across all holders. */
export function allocatedUnits(pool: ResourcePool): number {
  return pool.allocations.reduce((sum, a) => sum + a.units, 0);
}

/** Remaining units the pool can still allocate. */
export function availableUnits(pool: ResourcePool): number {
  return pool.capacity - allocatedUnits(pool);
}

export function poolUsage(pool: ResourcePool): PoolUsage {
  const allocated = allocatedUnits(pool);
  return {
    capacity: pool.capacity,
    allocated,
    available: pool.capacity - allocated,
    utilization: pool.capacity === 0 ? 0 : allocated / pool.capacity,
  };
}

function findHolder(pool: ResourcePool, holder: string): PoolAllocation | undefined {
  return pool.allocations.find((a) => a.holder === holder);
}

/**
 * Allocates `units` to `holder`, creating the holder's entry when absent.
 * Throws when the request would exceed the pool's remaining capacity.
 */
export function allocate(
  pool: ResourcePool,
  holder: string,
  units: number,
  weight?: number,
): ResourcePool {
  if (!holder.trim()) throw new PoolError('Holder is required');
  if (!Number.isInteger(units) || units < 0) {
    throw new PoolError('Allocation units must be a non-negative integer');
  }
  if (weight !== undefined && (!Number.isFinite(weight) || weight <= 0)) {
    throw new PoolError('Allocation weight must be a positive number');
  }
  const existing = findHolder(pool, holder);
  const current = existing?.units ?? 0;
  const delta = units - current;
  if (delta > availableUnits(pool)) {
    throw new PoolError(
      `Allocation of ${units} exceeds available capacity (${availableUnits(pool)} available)`,
    );
  }
  if (existing) {
    existing.units = units;
    if (weight !== undefined) existing.weight = weight;
  } else {
    pool.allocations.push({ holder, units, weight });
  }
  return pool;
}

/** Releases `units` from `holder`; throws when the holder lacks them. */
export function release(pool: ResourcePool, holder: string, units: number): ResourcePool {
  if (!Number.isInteger(units) || units < 0) {
    throw new PoolError('Release units must be a non-negative integer');
  }
  const existing = findHolder(pool, holder);
  if (!existing || existing.units < units) {
    throw new PoolError(`Holder ${holder} cannot release ${units} units`);
  }
  existing.units -= units;
  if (existing.units === 0) {
    pool.allocations = pool.allocations.filter((a) => a.holder !== holder);
  }
  return pool;
}

/**
 * Rebalances the pool's allocated units across holders in proportion to
 * their weights. The total allocated stays the same; leftover units from
 * integer rounding go to the holders with the largest remainders.
 */
export function rebalance(pool: ResourcePool): ResourcePool {
  const total = allocatedUnits(pool);
  if (pool.allocations.length === 0 || total === 0) return pool;

  const weights = pool.allocations.map((a) => a.weight ?? 1);
  const weightSum = weights.reduce((sum, w) => sum + w, 0);

  const exact = weights.map((w) => (total * w) / weightSum);
  const floors = exact.map((value) => Math.floor(value));
  let remainder = total - floors.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (const { index } of order) {
    if (remainder <= 0) break;
    floors[index] += 1;
    remainder -= 1;
  }

  pool.allocations.forEach((allocation, index) => {
    allocation.units = floors[index];
  });
  pool.allocations = pool.allocations.filter((a) => a.units > 0);
  return pool;
}
