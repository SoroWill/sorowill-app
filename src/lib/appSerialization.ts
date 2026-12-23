/**
 * App serialization (#1022): serialize the app's portable state (wills, address
 * book, activity log) to multiple formats, deserialize it back, and validate
 * round-trips.
 *
 * Formats: JSON (canonical, lossless), CSV (tabular wills), and a compact
 * base64url "bundle" string for sharing. Deserialization is strict: unknown
 * versions, malformed payloads and invalid records are rejected with a typed
 * error rather than silently dropped.
 */
import type { Will } from '@sorowill/sdk';

import { type AddressBookEntry, isBookAddress } from '@/lib/addressBook';
import { type ActivityEntry } from '@/lib/activityLog';

export const APP_SERIALIZATION_VERSION = 1;

export type SerializationFormat = 'json' | 'csv' | 'bundle';

export interface SerializedAppState {
  version: number;
  exportedAt: string;
  wills: Will[];
  addressBook: AddressBookEntry[];
  activityLog: ActivityEntry[];
}

export class SerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SerializationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWillLike(value: unknown): value is Will {
  if (!isRecord(value)) return false;
  return (
    (typeof value.id === 'string' || typeof value.id === 'number') &&
    typeof value.owner === 'string' &&
    typeof value.token === 'string' &&
    Array.isArray(value.beneficiaries) &&
    Array.isArray(value.guardians)
  );
}

function isAddressBookEntry(value: unknown): value is AddressBookEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.address === 'string' &&
    isBookAddress(value.address) &&
    typeof value.label === 'string' &&
    Array.isArray(value.tags) &&
    value.tags.every((t) => typeof t === 'string')
  );
}

function isActivityEntry(value: unknown): value is ActivityEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.action === 'string' &&
    typeof value.timestamp === 'string' &&
    typeof value.detail === 'string'
  );
}

/** Normalizes a will so JSON round-trips are stable (Dates -> ISO strings, bigint -> string). */
function normalizeWill(will: Will): Will {
  const raw = will as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value instanceof Date) out[key] = value.toISOString();
    else if (typeof value === 'bigint') out[key] = value.toString();
    else out[key] = value;
  }
  return out as unknown as Will;
}

export function createAppState(
  input: Partial<Omit<SerializedAppState, 'version' | 'exportedAt'>> = {},
  exportedAt: Date = new Date(),
): SerializedAppState {
  return {
    version: APP_SERIALIZATION_VERSION,
    exportedAt: exportedAt.toISOString(),
    wills: (input.wills ?? []).map(normalizeWill),
    addressBook: input.addressBook ?? [],
    activityLog: input.activityLog ?? [],
  };
}

function escapeCsv(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

const CSV_HEADERS = ['id', 'owner', 'token', 'status', 'balance', 'checkinPeriodDays', 'gracePeriodDays', 'beneficiaries', 'guardians'] as const;

function willsToCsv(wills: Will[]): string {
  const rows = wills.map((will) => {
    const raw = will as unknown as Record<string, unknown>;
    return [
      raw.id,
      raw.owner,
      raw.token,
      raw.status,
      raw.balance,
      raw.checkinPeriodDays,
      raw.gracePeriodDays,
      raw.beneficiaries,
      raw.guardians,
    ]
      .map(escapeCsv)
      .join(',');
  });
  return [CSV_HEADERS.join(','), ...rows].join('\n');
}

function csvToWills(csv: string): Will[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const header = parseCsvLine(lines[0]);
  const index = (name: string) => header.indexOf(name);
  const required = ['id', 'owner', 'token', 'beneficiaries', 'guardians'];
  for (const name of required) {
    if (index(name) === -1) throw new SerializationError(`CSV is missing required column "${name}".`);
  }
  return lines.slice(1).map((line, rowIndex) => {
    const cells = parseCsvLine(line);
    const get = (name: string) => {
      const i = index(name);
      return i === -1 ? '' : (cells[i] ?? '');
    };
    const parseJsonCell = (name: string): unknown => {
      const cell = get(name);
      if (!cell) return [];
      try {
        return JSON.parse(cell);
      } catch {
        throw new SerializationError(`CSV row ${rowIndex + 2}: column "${name}" is not valid JSON.`);
      }
    };
    const will = {
      id: get('id'),
      owner: get('owner'),
      token: get('token'),
      status: get('status'),
      balance: get('balance'),
      checkinPeriodDays: Number(get('checkinPeriodDays')) || 0,
      gracePeriodDays: Number(get('gracePeriodDays')) || 0,
      beneficiaries: parseJsonCell('beneficiaries'),
      guardians: parseJsonCell('guardians'),
    };
    if (!isWillLike(will)) {
      throw new SerializationError(`CSV row ${rowIndex + 2} is not a valid will record.`);
    }
    return will as unknown as Will;
  });
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

/** Serializes app state to the requested format. */
export function serializeAppState(state: SerializedAppState, format: SerializationFormat = 'json'): string {
  const normalized = createAppState(state, new Date(state.exportedAt));
  if (format === 'json') return JSON.stringify(normalized, null, 2);
  if (format === 'csv') return willsToCsv(normalized.wills);
  if (format === 'bundle') return toBase64Url(JSON.stringify(normalized));
  throw new SerializationError(`Unsupported serialization format: ${String(format)}`);
}

/** Deserializes app state from the requested format, validating every record. */
export function deserializeAppState(payload: string, format: SerializationFormat = 'json'): SerializedAppState {
  if (format === 'csv') {
    return createAppState({ wills: csvToWills(payload) });
  }
  let text = payload;
  if (format === 'bundle') {
    try {
      text = fromBase64Url(payload.trim());
    } catch {
      throw new SerializationError('Bundle payload is not valid base64url.');
    }
  } else if (format !== 'json') {
    throw new SerializationError(`Unsupported serialization format: ${String(format)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SerializationError('Payload is not valid JSON.');
  }
  if (!isRecord(parsed)) throw new SerializationError('Payload must be a JSON object.');
  if (parsed.version !== APP_SERIALIZATION_VERSION) {
    throw new SerializationError(`Unsupported serialization version: ${String(parsed.version)}.`);
  }
  const wills = parsed.wills;
  const addressBook = parsed.addressBook;
  const activityLog = parsed.activityLog;
  if (!Array.isArray(wills) || !wills.every(isWillLike)) {
    throw new SerializationError('Payload contains invalid will records.');
  }
  if (!Array.isArray(addressBook) || !addressBook.every(isAddressBookEntry)) {
    throw new SerializationError('Payload contains invalid address book entries.');
  }
  if (!Array.isArray(activityLog) || !activityLog.every(isActivityEntry)) {
    throw new SerializationError('Payload contains invalid activity log entries.');
  }
  return createAppState(
    { wills, addressBook, activityLog },
    typeof parsed.exportedAt === 'string' ? new Date(parsed.exportedAt) : new Date(),
  );
}

export interface RoundTripResult {
  ok: boolean;
  format: SerializationFormat;
  error?: string;
}

/** Serializes then deserializes and checks the result matches the input. */
export function validateRoundTrip(state: SerializedAppState, format: SerializationFormat = 'json'): RoundTripResult {
  try {
    const encoded = serializeAppState(state, format);
    const decoded = deserializeAppState(encoded, format);
    const expected = createAppState(state, new Date(state.exportedAt));
    const same =
      JSON.stringify(decoded.wills) === JSON.stringify(expected.wills) &&
      JSON.stringify(decoded.addressBook) === JSON.stringify(expected.addressBook) &&
      JSON.stringify(decoded.activityLog) === JSON.stringify(expected.activityLog);
    return same ? { ok: true, format } : { ok: false, format, error: 'Round-trip mismatch.' };
  } catch (error) {
    return { ok: false, format, error: error instanceof Error ? error.message : String(error) };
  }
}
