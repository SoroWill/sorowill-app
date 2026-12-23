/**
 * Atomic multi-step operations over browser storage.
 *
 * A transaction snapshots every key it touches before the first write. If any
 * step throws, all touched keys are restored to their pre-transaction values so
 * no partial changes are left behind. Nested transactions join the outer one.
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TransactionOptions {
  /** Storage backend; defaults to `window.localStorage` when available. */
  storage?: StorageLike | null;
}

interface Snapshot {
  key: string;
  value: string | null;
}

interface TransactionState {
  storage: StorageLike;
  snapshots: Map<string, Snapshot>;
  committed: boolean;
}

let active: TransactionState | null = null;

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function resolveStorage(options?: TransactionOptions): StorageLike {
  const store = options?.storage ?? defaultStorage();
  if (!store) throw new Error('Atomic transactions require a storage backend.');
  return store;
}

function snapshotKey(state: TransactionState, key: string): void {
  if (state.snapshots.has(key)) return;
  state.snapshots.set(key, { key, value: state.storage.getItem(key) });
}

/** Reads a key through the active transaction, recording it for rollback. */
export function txGet(key: string, options?: TransactionOptions): string | null {
  const state = active;
  if (state) {
    snapshotKey(state, key);
    return state.storage.getItem(key);
  }
  return resolveStorage(options).getItem(key);
}

/** Writes a key, snapshotting its previous value first. */
export function txSet(key: string, value: string, options?: TransactionOptions): void {
  const state = active;
  if (state) {
    snapshotKey(state, key);
    state.storage.setItem(key, value);
    return;
  }
  resolveStorage(options).setItem(key, value);
}

/** Removes a key, snapshotting its previous value first. */
export function txRemove(key: string, options?: TransactionOptions): void {
  const state = active;
  if (state) {
    snapshotKey(state, key);
    state.storage.removeItem(key);
    return;
  }
  resolveStorage(options).removeItem(key);
}

function rollback(state: TransactionState): void {
  for (const { key, value } of state.snapshots.values()) {
    try {
      if (value === null) state.storage.removeItem(key);
      else state.storage.setItem(key, value);
    } catch {
      // Best effort: keep restoring the remaining keys.
    }
  }
}

/**
 * Runs `work` atomically. Every key read or written through `txGet`/`txSet`/
 * `txRemove` is restored if `work` throws, and the error is re-thrown.
 */
export async function runAtomic<T>(
  work: () => T | Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  if (active) {
    // Nested call: join the outer transaction so the whole unit rolls back together.
    return await work();
  }
  const state: TransactionState = {
    storage: resolveStorage(options),
    snapshots: new Map(),
    committed: false,
  };
  active = state;
  try {
    const result = await work();
    state.committed = true;
    return result;
  } catch (error) {
    rollback(state);
    throw error;
  } finally {
    active = null;
  }
}

/** Synchronous variant for purely synchronous multi-step operations. */
export function runAtomicSync<T>(work: () => T, options?: TransactionOptions): T {
  if (active) return work();
  const state: TransactionState = {
    storage: resolveStorage(options),
    snapshots: new Map(),
    committed: false,
  };
  active = state;
  try {
    const result = work();
    state.committed = true;
    return result;
  } catch (error) {
    rollback(state);
    throw error;
  } finally {
    active = null;
  }
}

/** True while a transaction is in progress. */
export function isTransactionActive(): boolean {
  return active !== null;
}
