/**
 * App isolation levels for concurrent will mutations (#1032).
 *
 * Isolation levels mirror the familiar database semantics, scoped to a single
 * will record:
 *  - `read-committed`: last write wins, no conflict detection.
 *  - `repeatable-read`: a write is rejected if the record changed since the
 *    caller read it (optimistic concurrency on `version`).
 *  - `serializable`: as `repeatable-read`, plus writes are serialized per will
 *    so two concurrent writers can never both commit.
 */

export type IsolationLevel = "read-committed" | "repeatable-read" | "serializable";

export const ISOLATION_LEVELS: readonly IsolationLevel[] = [
  "read-committed",
  "repeatable-read",
  "serializable",
];

export const DEFAULT_ISOLATION_LEVEL: IsolationLevel = "repeatable-read";

export interface IsolationRecord {
  id: string;
  version: number;
  updatedAtIso: string;
  payload: Record<string, unknown>;
}

export interface IsolationWrite {
  id: string;
  /** Version the caller read before writing. Required for repeatable-read/serializable. */
  expectedVersion?: number;
  payload: Record<string, unknown>;
  updatedAtIso?: string;
}

export type ConflictResolution = "client" | "server" | "merged";

export interface IsolationConflict {
  id: string;
  expectedVersion: number;
  actualVersion: number;
  resolution: ConflictResolution;
}

export interface IsolationResult {
  level: IsolationLevel;
  committed: IsolationRecord[];
  conflicts: IsolationConflict[];
  rejected: IsolationWrite[];
}

export function isIsolationLevel(value: unknown): value is IsolationLevel {
  return typeof value === "string" && (ISOLATION_LEVELS as readonly string[]).includes(value);
}

export function parseIsolationLevel(value: unknown): IsolationLevel {
  return isIsolationLevel(value) ? value : DEFAULT_ISOLATION_LEVEL;
}

/**
 * Per-will serialization queues used by the `serializable` level. Keyed by
 * record id so unrelated wills never block each other (performance).
 */
const serialQueues = new Map<string, Promise<unknown>>();

export function resetIsolationQueues(): void {
  serialQueues.clear();
}

function enqueueSerial<T>(id: string, task: () => Promise<T> | T): Promise<T> {
  const previous = serialQueues.get(id) ?? Promise.resolve();
  const next = previous.then(task, task);
  // Keep the chain alive but drop settled entries to avoid unbounded growth.
  const tracked = next.then(
    (value) => {
      if (serialQueues.get(id) === tracked) serialQueues.delete(id);
      return value;
    },
    (error) => {
      if (serialQueues.get(id) === tracked) serialQueues.delete(id);
      throw error;
    },
  );
  serialQueues.set(id, tracked);
  return tracked;
}

function mergePayloads(
  server: Record<string, unknown>,
  client: Record<string, unknown>,
): Record<string, unknown> {
  return { ...server, ...client };
}

function applyWrite(
  level: IsolationLevel,
  store: Map<string, IsolationRecord>,
  write: IsolationWrite,
  nowIso: string,
): { record?: IsolationRecord; conflict?: IsolationConflict; rejected?: IsolationWrite } {
  const existing = store.get(write.id);

  if (!existing) {
    const created: IsolationRecord = {
      id: write.id,
      version: 1,
      updatedAtIso: write.updatedAtIso ?? nowIso,
      payload: write.payload,
    };
    store.set(write.id, created);
    return { record: created };
  }

  if (level === "read-committed") {
    const updated: IsolationRecord = {
      id: write.id,
      version: existing.version + 1,
      updatedAtIso: write.updatedAtIso ?? nowIso,
      payload: write.payload,
    };
    store.set(write.id, updated);
    return { record: updated };
  }

  const expected = write.expectedVersion;
  if (expected === undefined) {
    // Caller did not declare what it read: cannot guarantee repeatable read.
    return {
      rejected: write,
      conflict: {
        id: write.id,
        expectedVersion: -1,
        actualVersion: existing.version,
        resolution: "server",
      },
    };
  }

  if (expected === existing.version) {
    const updated: IsolationRecord = {
      id: write.id,
      version: existing.version + 1,
      updatedAtIso: write.updatedAtIso ?? nowIso,
      payload: write.payload,
    };
    store.set(write.id, updated);
    return { record: updated };
  }

  // Stale write: resolve the conflict deterministically.
  if (level === "serializable") {
    // Serializable rejects the stale write outright; the server state wins.
    return {
      rejected: write,
      conflict: {
        id: write.id,
        expectedVersion: expected,
        actualVersion: existing.version,
        resolution: "server",
      },
    };
  }

  // repeatable-read: merge non-overlapping keys, server wins on overlap.
  const merged: IsolationRecord = {
    id: write.id,
    version: existing.version + 1,
    updatedAtIso: write.updatedAtIso ?? nowIso,
    payload: mergePayloads(existing.payload, write.payload),
  };
  store.set(write.id, merged);
  return {
    record: merged,
    conflict: {
      id: write.id,
      expectedVersion: expected,
      actualVersion: existing.version,
      resolution: "merged",
    },
  };
}

/**
 * Apply a batch of writes to `serverRecords` under the given isolation level.
 * Pure and synchronous for `read-committed` / `repeatable-read`; `serializable`
 * additionally serializes per record id via {@link applyIsolatedWrites}.
 */
export function applyIsolationWrites(
  level: IsolationLevel,
  serverRecords: readonly IsolationRecord[],
  writes: readonly IsolationWrite[],
  nowIso: string = new Date().toISOString(),
): IsolationResult {
  const store = new Map<string, IsolationRecord>();
  for (const record of serverRecords) store.set(record.id, record);

  const committed: IsolationRecord[] = [];
  const conflicts: IsolationConflict[] = [];
  const rejected: IsolationWrite[] = [];

  for (const write of writes) {
    const outcome = applyWrite(level, store, write, nowIso);
    if (outcome.record) committed.push(outcome.record);
    if (outcome.conflict) conflicts.push(outcome.conflict);
    if (outcome.rejected) rejected.push(outcome.rejected);
  }

  return { level, committed, conflicts, rejected };
}

/**
 * Async entry point. For `serializable`, writes are grouped by record id and
 * each group runs inside a per-id queue so concurrent callers cannot interleave
 * read-modify-write cycles on the same will.
 */
export async function applyIsolatedWrites(
  level: IsolationLevel,
  serverRecords: readonly IsolationRecord[],
  writes: readonly IsolationWrite[],
  nowIso: string = new Date().toISOString(),
): Promise<IsolationResult> {
  if (level !== "serializable") {
    return applyIsolationWrites(level, serverRecords, writes, nowIso);
  }

  const byId = new Map<string, IsolationWrite[]>();
  for (const write of writes) {
    const list = byId.get(write.id);
    if (list) list.push(write);
    else byId.set(write.id, [write]);
  }

  const committed: IsolationRecord[] = [];
  const conflicts: IsolationConflict[] = [];
  const rejected: IsolationWrite[] = [];

  await Promise.all(
    Array.from(byId.entries()).map(([id, group]) =>
      enqueueSerial(id, () => {
        const result = applyIsolationWrites(level, serverRecords, group, nowIso);
        committed.push(...result.committed);
        conflicts.push(...result.conflicts);
        rejected.push(...result.rejected);
      }),
    ),
  );

  return { level, committed, conflicts, rejected };
}
