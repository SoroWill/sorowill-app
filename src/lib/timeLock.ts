/**
 * App-level time-lock (#1036). Operations can be scheduled to run only after a
 * delay, and cancelled while still pending. Pending operations are persisted in
 * `localStorage` so a reload does not lose them, and are keyed by wallet so one
 * account never sees another's queue.
 */

export const TIME_LOCK_KEY = 'sorowill:time-lock';
/** Oldest finished entries are dropped once the queue grows past this. */
export const TIME_LOCK_LIMIT = 200;

export type TimeLockStatus = 'pending' | 'executed' | 'cancelled';

export interface TimeLockOperation {
  /** Unique id for the operation. */
  id: string;
  /** Wallet address of the user who scheduled it, or `null` when none was connected. */
  user: string | null;
  /** Human readable description of the operation. */
  label: string;
  /** ISO 8601 timestamp of when the operation was scheduled. */
  createdAt: string;
  /** ISO 8601 timestamp of the earliest moment the operation may run. */
  executeAt: string;
  status: TimeLockStatus;
  /** ISO 8601 timestamp of when the operation was executed or cancelled. */
  settledAt?: string;
}

export interface TimeLockOptions {
  /** Injectable clock, for deterministic tests. */
  now?: Date;
  /** Injectable id generator, for deterministic tests. */
  id?: string;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function isOperation(value: unknown): value is TimeLockOperation {
  if (!value || typeof value !== 'object') return false;
  const op = value as Partial<TimeLockOperation>;
  return (
    typeof op.id === 'string' &&
    typeof op.label === 'string' &&
    typeof op.createdAt === 'string' &&
    typeof op.executeAt === 'string' &&
    (op.status === 'pending' || op.status === 'executed' || op.status === 'cancelled') &&
    (op.user === null || typeof op.user === 'string')
  );
}

function readAll(): TimeLockOperation[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(TIME_LOCK_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isOperation) : [];
  } catch {
    return [];
  }
}

function writeAll(operations: TimeLockOperation[]): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(TIME_LOCK_KEY, JSON.stringify(operations.slice(-TIME_LOCK_LIMIT)));
  } catch {
    // Storage full or blocked (private mode): the operation itself still succeeds.
  }
}

/** Every operation in the queue, oldest first. */
export function getTimeLockOperations(): TimeLockOperation[] {
  return readAll();
}

/** Operations for one wallet (or the wallet-less ones when `user` is `null`), oldest first. */
export function getTimeLockOperationsForUser(user: string | null): TimeLockOperation[] {
  return readAll().filter((op) => op.user === user);
}

/** Pending operations whose delay has elapsed as of `now`. */
export function getDueOperations(now: Date = new Date(), user?: string | null): TimeLockOperation[] {
  const nowMs = now.getTime();
  return readAll().filter(
    (op) =>
      op.status === 'pending' &&
      Date.parse(op.executeAt) <= nowMs &&
      (user === undefined || op.user === user),
  );
}

/**
 * Schedules an operation to become executable after `delayMs`. Returns the
 * pending operation. Throws when the delay is negative or not finite.
 */
export function scheduleOperation(
  label: string,
  delayMs: number,
  user: string | null,
  options: TimeLockOptions = {},
): TimeLockOperation {
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new Error('Time-lock delay must be a non-negative number of milliseconds.');
  }
  const now = options.now ?? new Date();
  const operation: TimeLockOperation = {
    id:
      options.id ??
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${now.getTime()}-${Math.random()}`),
    user,
    label,
    createdAt: now.toISOString(),
    executeAt: new Date(now.getTime() + delayMs).toISOString(),
    status: 'pending',
  };

  writeAll([...readAll(), operation]);
  return operation;
}

/** Cancels a pending operation. Returns the cancelled operation, or `null` when it is not pending. */
export function cancelOperation(id: string, options: TimeLockOptions = {}): TimeLockOperation | null {
  const operations = readAll();
  const index = operations.findIndex((op) => op.id === id);
  if (index === -1 || operations[index].status !== 'pending') return null;

  const cancelled: TimeLockOperation = {
    ...operations[index],
    status: 'cancelled',
    settledAt: (options.now ?? new Date()).toISOString(),
  };
  operations[index] = cancelled;
  writeAll(operations);
  return cancelled;
}

/**
 * Runs every due pending operation through `executor`, marking each one
 * `executed` only when the executor resolves. A rejected executor leaves the
 * operation pending so it can be retried. Returns the operations that ran.
 */
export async function executeDueOperations(
  executor: (operation: TimeLockOperation) => void | Promise<void>,
  options: TimeLockOptions & { user?: string | null } = {},
): Promise<TimeLockOperation[]> {
  const now = options.now ?? new Date();
  const due = getDueOperations(now, options.user);
  const executed: TimeLockOperation[] = [];

  for (const operation of due) {
    try {
      await executor(operation);
    } catch {
      continue;
    }
    const operations = readAll();
    const index = operations.findIndex((op) => op.id === operation.id);
    if (index === -1 || operations[index].status !== 'pending') continue;
    const settled: TimeLockOperation = {
      ...operations[index],
      status: 'executed',
      settledAt: now.toISOString(),
    };
    operations[index] = settled;
    writeAll(operations);
    executed.push(settled);
  }

  return executed;
}

/** Removes every operation, or only those of one wallet when `user` is given. */
export function clearTimeLock(user?: string | null): void {
  if (!isBrowser()) return;
  try {
    if (user === undefined) {
      window.localStorage.removeItem(TIME_LOCK_KEY);
      return;
    }
    writeAll(readAll().filter((op) => op.user !== user));
  } catch {
    // Nothing to do: the queue is best effort.
  }
}
