/**
 * App state checkpointing (#1034).
 *
 * Captures a snapshot of the app's in-browser state (the NewWill draft, the
 * activity log and the address book), can restore that snapshot back into
 * storage, and keeps the checkpoint store bounded so it cannot fill up.
 * Everything stays in `localStorage`; nothing leaves the browser.
 */

export const CHECKPOINT_STORAGE_KEY = 'sorowill:checkpoints:v1';
/** Oldest checkpoints are dropped once the store grows past this. */
export const CHECKPOINT_LIMIT = 10;

/** Storage keys captured by a checkpoint. */
export const CHECKPOINTED_KEYS = [
  'sorowill-form-draft',
  'sorowill:activity-log',
  'sorowill:address-book:v1',
] as const;

export interface Checkpoint {
  /** Unique id for the checkpoint. */
  id: string;
  /** ISO 8601 timestamp of when the checkpoint was taken. */
  createdAt: string;
  /** Optional human readable label. */
  label?: string;
  /** Raw storage values keyed by storage key; `null` when the key was absent. */
  state: Record<string, string | null>;
}

export interface CheckpointOptions {
  /** Injectable clock, for deterministic tests. */
  now?: Date;
  /** Injectable id generator, for deterministic tests. */
  id?: string;
  /** Storage keys to capture; defaults to `CHECKPOINTED_KEYS`. */
  keys?: readonly string[];
}

type CheckpointStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function isCheckpoint(value: unknown): value is Checkpoint {
  if (!value || typeof value !== 'object') return false;
  const cp = value as Partial<Checkpoint>;
  if (typeof cp.id !== 'string' || typeof cp.createdAt !== 'string') return false;
  if (cp.label !== undefined && typeof cp.label !== 'string') return false;
  if (!cp.state || typeof cp.state !== 'object') return false;
  return Object.values(cp.state as Record<string, unknown>).every(
    (v) => v === null || typeof v === 'string',
  );
}

function resolveStorage(storage?: CheckpointStorage): CheckpointStorage | null {
  if (storage) return storage;
  return isBrowser() ? window.localStorage : null;
}

/** Every stored checkpoint, oldest first. Returns `[]` when storage is unavailable or corrupt. */
export function listCheckpoints(storage?: CheckpointStorage): Checkpoint[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isCheckpoint) : [];
  } catch {
    return [];
  }
}

function writeCheckpoints(store: CheckpointStorage, checkpoints: Checkpoint[]): boolean {
  try {
    store.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(checkpoints.slice(-CHECKPOINT_LIMIT)));
    return true;
  } catch {
    // Quota exceeded or storage disabled: checkpointing is best-effort.
    return false;
  }
}

/**
 * Captures the current app state into a new checkpoint and returns it.
 * Returns `null` when storage is unavailable or the checkpoint could not be saved.
 */
export function createCheckpoint(
  label?: string,
  options: CheckpointOptions = {},
  storage?: CheckpointStorage,
): Checkpoint | null {
  const store = resolveStorage(storage);
  if (!store) return null;

  const keys = options.keys ?? CHECKPOINTED_KEYS;
  const state: Record<string, string | null> = {};
  for (const key of keys) {
    try {
      state[key] = store.getItem(key);
    } catch {
      state[key] = null;
    }
  }

  const checkpoint: Checkpoint = {
    id:
      options.id ??
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`),
    createdAt: (options.now ?? new Date()).toISOString(),
    ...(label ? { label } : {}),
    state,
  };

  const saved = writeCheckpoints(store, [...listCheckpoints(store), checkpoint]);
  return saved ? checkpoint : null;
}

/**
 * Restores the state captured by `checkpointId` back into storage.
 * Keys that were absent when the checkpoint was taken are removed.
 * Returns true when the checkpoint was found and applied.
 */
export function restoreCheckpoint(checkpointId: string, storage?: CheckpointStorage): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;

  const checkpoint = listCheckpoints(store).find((cp) => cp.id === checkpointId);
  if (!checkpoint) return false;

  try {
    for (const [key, value] of Object.entries(checkpoint.state)) {
      if (value === null) store.removeItem(key);
      else store.setItem(key, value);
    }
    return true;
  } catch {
    return false;
  }
}

/** Removes one checkpoint from the store. Returns true when it existed. */
export function deleteCheckpoint(checkpointId: string, storage?: CheckpointStorage): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;

  const checkpoints = listCheckpoints(store);
  const remaining = checkpoints.filter((cp) => cp.id !== checkpointId);
  if (remaining.length === checkpoints.length) return false;
  return writeCheckpoints(store, remaining);
}

/** Removes every checkpoint from the store. */
export function clearCheckpoints(storage?: CheckpointStorage): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    // Storage disabled: nothing to clear.
  }
}
