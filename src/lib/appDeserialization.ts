/**
 * Deserialization of the persisted app state from storage (#1023).
 *
 * The app persists a small JSON envelope under a single storage key. Reading it
 * back must never trust the stored bytes: the payload is parsed, structurally
 * validated, and any failure is reported as a typed result instead of throwing.
 */

/** Storage key the app state is persisted under. */
export const APP_STATE_STORAGE_KEY = 'sorowill:app-state:v1';

/** Version of the persisted envelope layout, bumped if the shape changes. */
export const APP_STATE_VERSION = 1;

/** Highest wizard step index the persisted form state may hold. */
export const APP_STATE_MAX_STEP = 4;

export interface AppStateBeneficiary {
  address: string;
  percentage: number;
}

export interface AppState {
  step: number;
  token: string;
  amount: string;
  beneficiaries: AppStateBeneficiary[];
  checkinPeriodDays: number;
  gracePeriodDays: number;
  guardians: string[];
}

export interface AppStateEnvelope {
  version: number;
  savedAt: string;
  state: AppState;
}

export type AppStateErrorCode = 'missing' | 'malformed' | 'unsupported-version' | 'invalid-shape';

export type AppStateLoadResult =
  | { status: 'ok'; state: AppState; savedAt: string }
  | { status: 'error'; code: AppStateErrorCode; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBeneficiary(value: unknown): value is AppStateBeneficiary {
  if (!isRecord(value)) return false;
  return (
    typeof value.address === 'string' &&
    value.address.trim().length > 0 &&
    typeof value.percentage === 'number' &&
    Number.isFinite(value.percentage) &&
    value.percentage >= 0 &&
    value.percentage <= 100
  );
}

/** Structural validation of the persisted app state. */
export function isValidAppState(value: unknown): value is AppState {
  if (!isRecord(value)) return false;

  if (typeof value.step !== 'number' || !Number.isInteger(value.step)) return false;
  if (value.step < 0 || value.step > APP_STATE_MAX_STEP) return false;
  if (typeof value.token !== 'string') return false;
  if (typeof value.amount !== 'string') return false;
  if (!Array.isArray(value.beneficiaries)) return false;
  if (!value.beneficiaries.every(isBeneficiary)) return false;
  if (typeof value.checkinPeriodDays !== 'number' || !Number.isFinite(value.checkinPeriodDays)) return false;
  if (value.checkinPeriodDays <= 0) return false;
  if (typeof value.gracePeriodDays !== 'number' || !Number.isFinite(value.gracePeriodDays)) return false;
  if (value.gracePeriodDays < 0) return false;
  if (!Array.isArray(value.guardians)) return false;
  if (!value.guardians.every((g: unknown) => typeof g === 'string' && g.trim().length > 0)) return false;

  return true;
}

/** Validates the versioned envelope that wraps the persisted state. */
export function isValidAppStateEnvelope(value: unknown): value is AppStateEnvelope {
  if (!isRecord(value)) return false;
  if (typeof value.version !== 'number' || !Number.isInteger(value.version)) return false;
  if (typeof value.savedAt !== 'string' || Number.isNaN(Date.parse(value.savedAt))) return false;
  return isValidAppState(value.state);
}

/**
 * Parses a raw JSON string from storage into an app state.
 *
 * Never throws: malformed JSON, an unknown envelope version and an invalid
 * shape each produce a distinct error code so callers can react accordingly.
 */
export function parseAppState(raw: string | null | undefined): AppStateLoadResult {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { status: 'error', code: 'missing', message: 'No persisted app state found.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'error', code: 'malformed', message: 'Persisted app state is not valid JSON.' };
  }

  if (!isRecord(parsed)) {
    return { status: 'error', code: 'invalid-shape', message: 'Persisted app state must be an object.' };
  }

  if (typeof parsed.version !== 'number' || !Number.isInteger(parsed.version)) {
    return { status: 'error', code: 'invalid-shape', message: 'Persisted app state is missing a version.' };
  }

  if (parsed.version !== APP_STATE_VERSION) {
    return {
      status: 'error',
      code: 'unsupported-version',
      message: `Unsupported app state version: ${parsed.version}.`,
    };
  }

  if (!isValidAppStateEnvelope(parsed)) {
    return { status: 'error', code: 'invalid-shape', message: 'Persisted app state has an invalid shape.' };
  }

  return { status: 'ok', state: parsed.state, savedAt: parsed.savedAt };
}

/**
 * Reads and deserializes the app state from `storage`.
 *
 * A corrupt or unsupported entry is removed from storage so it is never
 * offered again; the caller decides how to surface the error.
 */
export function loadAppState(
  storage: Pick<Storage, 'getItem' | 'removeItem'>,
): AppStateLoadResult {
  let raw: string | null;
  try {
    raw = storage.getItem(APP_STATE_STORAGE_KEY);
  } catch {
    return { status: 'error', code: 'missing', message: 'Storage is unavailable.' };
  }

  const result = parseAppState(raw);
  if (result.status === 'error' && result.code !== 'missing') {
    try {
      storage.removeItem(APP_STATE_STORAGE_KEY);
    } catch {
      // Storage may be read-only; the invalid entry is simply ignored.
    }
  }
  return result;
}

/** Serializes an app state into the persisted envelope. */
export function serializeAppState(state: AppState, savedAt: Date = new Date()): string {
  const envelope: AppStateEnvelope = {
    version: APP_STATE_VERSION,
    savedAt: savedAt.toISOString(),
    state,
  };
  return JSON.stringify(envelope);
}
