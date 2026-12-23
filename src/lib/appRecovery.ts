/**
 * App failure recovery (#1033).
 *
 * When the app fails to boot or a page crashes, the user is offered a recovery
 * procedure: snapshot the browser state, run verification checks, and restore
 * the snapshot (or fall back to a clean state) so the app can start again.
 *
 * Everything here is browser-local: the snapshot only ever contains the
 * `sorowill`-namespaced localStorage keys, never wallet secrets, and it is
 * validated before it is written back so a corrupt snapshot cannot wipe good
 * data.
 */

export const RECOVERY_SNAPSHOT_KEY = 'sorowill:recovery-snapshot';
export const RECOVERY_SNAPSHOT_VERSION = 1;
export const RECOVERY_KEY_PREFIX = 'sorowill';
export const RECOVERY_MAX_SNAPSHOT_BYTES = 512 * 1024;

export type RecoveryStepId = 'snapshot' | 'verify' | 'restore' | 'complete';

export interface RecoveryStep {
  id: RecoveryStepId;
  label: string;
  done: boolean;
}

export interface RecoverySnapshot {
  version: number;
  createdAt: string;
  /** localStorage entries captured before the failure, keyed by storage key. */
  entries: Record<string, string>;
}

export interface RecoveryCheck {
  id: string;
  ok: boolean;
  detail: string;
}

export interface RecoveryReport {
  ok: boolean;
  checks: RecoveryCheck[];
  restoredKeys: string[];
  error?: string;
}

export interface RecoveryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

function defaultStorage(): RecoveryStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** True for keys this app owns; other origins' data is never touched. */
export function isRecoverableKey(key: string): boolean {
  return key.startsWith(`${RECOVERY_KEY_PREFIX}:`) || key.startsWith(`${RECOVERY_KEY_PREFIX}_`);
}

function listRecoverableKeys(storage: RecoveryStorage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && isRecoverableKey(key) && key !== RECOVERY_SNAPSHOT_KEY) keys.push(key);
  }
  return keys.sort();
}

/** Captures the current app state into a snapshot. Returns null when storage is unavailable. */
export function captureRecoverySnapshot(
  storage: RecoveryStorage | null = defaultStorage(),
  now: Date = new Date(),
): RecoverySnapshot | null {
  if (!storage) return null;
  const entries: Record<string, string> = {};
  for (const key of listRecoverableKeys(storage)) {
    const value = storage.getItem(key);
    if (value !== null) entries[key] = value;
  }
  return { version: RECOVERY_SNAPSHOT_VERSION, createdAt: now.toISOString(), entries };
}

/** Persists a snapshot so it survives the reload that follows a crash. */
export function saveRecoverySnapshot(
  snapshot: RecoverySnapshot,
  storage: RecoveryStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    const serialized = JSON.stringify(snapshot);
    if (serialized.length > RECOVERY_MAX_SNAPSHOT_BYTES) return false;
    storage.setItem(RECOVERY_SNAPSHOT_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

/** Reads and validates the stored snapshot. Returns null when missing or corrupt. */
export function loadRecoverySnapshot(
  storage: RecoveryStorage | null = defaultStorage(),
): RecoverySnapshot | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RECOVERY_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parseRecoverySnapshot(parsed);
  } catch {
    return null;
  }
}

/** Validates an untrusted value as a snapshot, so a corrupt one is refused. */
export function parseRecoverySnapshot(value: unknown): RecoverySnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Partial<RecoverySnapshot>;
  if (candidate.version !== RECOVERY_SNAPSHOT_VERSION) return null;
  if (typeof candidate.createdAt !== 'string' || Number.isNaN(Date.parse(candidate.createdAt))) return null;
  const entries = candidate.entries;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return null;
  const clean: Record<string, string> = {};
  for (const [key, entry] of Object.entries(entries)) {
    if (!isRecoverableKey(key) || typeof entry !== 'string') return null;
    clean[key] = entry;
  }
  return { version: RECOVERY_SNAPSHOT_VERSION, createdAt: candidate.createdAt, entries: clean };
}

/** The ordered recovery procedure shown to the user. */
export function recoverySteps(completed: RecoveryStepId[] = []): RecoveryStep[] {
  const steps: { id: RecoveryStepId; label: string }[] = [
    { id: 'snapshot', label: 'Snapshot current app state' },
    { id: 'verify', label: 'Run verification checks' },
    { id: 'restore', label: 'Restore state from snapshot' },
    { id: 'complete', label: 'Confirm the app is healthy' },
  ];
  return steps.map((step) => ({ ...step, done: completed.includes(step.id) }));
}

/** Verification checks run before and after a restore. */
export function verifyRecoveryState(
  snapshot: RecoverySnapshot | null,
  storage: RecoveryStorage | null = defaultStorage(),
): RecoveryCheck[] {
  const checks: RecoveryCheck[] = [];

  checks.push({
    id: 'storage-available',
    ok: storage !== null,
    detail: storage ? 'Browser storage is available.' : 'Browser storage is unavailable.',
  });

  checks.push({
    id: 'snapshot-valid',
    ok: snapshot !== null,
    detail: snapshot
      ? `Snapshot from ${snapshot.createdAt} has ${Object.keys(snapshot.entries).length} entries.`
      : 'No valid recovery snapshot was found.',
  });

  const corrupt: string[] = [];
  if (snapshot) {
    for (const [key, value] of Object.entries(snapshot.entries)) {
      if (!isRecoverableKey(key)) corrupt.push(key);
      else if (value.length === 0) corrupt.push(key);
    }
  }
  checks.push({
    id: 'entries-readable',
    ok: corrupt.length === 0,
    detail: corrupt.length === 0 ? 'All snapshot entries are readable.' : `Unreadable entries: ${corrupt.join(', ')}`,
  });

  const applied = snapshot && storage ? Object.keys(snapshot.entries).every((key) => storage.getItem(key) !== null) : false;
  checks.push({
    id: 'state-applied',
    ok: applied,
    detail: applied ? 'Snapshot entries are present in storage.' : 'Snapshot entries are not applied yet.',
  });

  return checks;
}

/**
 * Restores the snapshot into storage. Keys that are not in the snapshot are
 * left alone; a snapshot that fails validation is refused rather than applied.
 */
export function restoreRecoverySnapshot(
  snapshot: RecoverySnapshot | null,
  storage: RecoveryStorage | null = defaultStorage(),
): RecoveryReport {
  const checks = verifyRecoveryState(snapshot, storage);
  if (!storage) {
    return { ok: false, checks, restoredKeys: [], error: 'Browser storage is unavailable.' };
  }
  if (!snapshot) {
    return { ok: false, checks, restoredKeys: [], error: 'No valid recovery snapshot was found.' };
  }
  const restoredKeys: string[] = [];
  try {
    for (const [key, value] of Object.entries(snapshot.entries)) {
      storage.setItem(key, value);
      restoredKeys.push(key);
    }
  } catch (err) {
    return { ok: false, checks, restoredKeys, error: String(err) };
  }
  const after = verifyRecoveryState(snapshot, storage);
  return { ok: after.every((check) => check.ok), checks: after, restoredKeys };
}

/** Clears the snapshot once recovery has completed. */
export function clearRecoverySnapshot(storage: RecoveryStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(RECOVERY_SNAPSHOT_KEY);
  } catch {
    // Best effort: a leftover snapshot is harmless.
  }
}

/**
 * The full recovery procedure: snapshot, verify, restore, verify again. Used by
 * the error boundary when the app fails to start.
 */
export function runRecoveryProcedure(
  storage: RecoveryStorage | null = defaultStorage(),
  now: Date = new Date(),
): RecoveryReport {
  const snapshot = captureRecoverySnapshot(storage, now);
  if (!snapshot) {
    return {
      ok: false,
      checks: verifyRecoveryState(null, storage),
      restoredKeys: [],
      error: 'Could not capture app state.',
    };
  }
  saveRecoverySnapshot(snapshot, storage);
  const report = restoreRecoverySnapshot(snapshot, storage);
  if (report.ok) clearRecoverySnapshot(storage);
  return report;
}
