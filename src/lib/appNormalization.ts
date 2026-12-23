/**
 * App data normalization (#1025).
 *
 * App records (wills, beneficiaries, guardians, sync records) arrive from the
 * contract, the mobile sync API and localStorage with inconsistent casing,
 * whitespace and duplicate entries. These pure helpers define one set of
 * normalization rules and apply them so every consumer sees the same shape.
 */

/** Trims and collapses internal whitespace; returns '' for non-strings. */
export function normalizeText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

/** Stellar addresses are case-sensitive base32; only trim surrounding space. */
export function normalizeAddress(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim();
}

/** Lowercases and trims an email address. */
export function normalizeEmailAddress(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

/** Normalizes a list of tags: trimmed, lowercased, de-duplicated, sorted. */
export function normalizeTagList(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const normalized = normalizeText(tag).toLowerCase();
    if (normalized) seen.add(normalized);
  }
  return Array.from(seen).sort();
}

/** Normalizes an ISO timestamp to a canonical UTC string, or null if invalid. */
export function normalizeTimestamp(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value.trim());
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

export interface NormalizedBeneficiary {
  address: string;
  percentage: number;
  label?: string;
}

/**
 * Normalizes a beneficiary list: trims addresses, drops entries without an
 * address, merges duplicates by address (summing percentages) and removes
 * empty labels. Order of first appearance is preserved.
 */
export function normalizeBeneficiaries(
  beneficiaries: readonly unknown[] | null | undefined,
): NormalizedBeneficiary[] {
  if (!Array.isArray(beneficiaries)) return [];
  const byAddress = new Map<string, NormalizedBeneficiary>();
  for (const raw of beneficiaries) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const address = normalizeAddress(entry.address);
    if (!address) continue;
    const percentage = Number(entry.percentage);
    const safePercentage = Number.isFinite(percentage) ? percentage : 0;
    const label = normalizeText(entry.label);
    const existing = byAddress.get(address);
    if (existing) {
      existing.percentage += safePercentage;
      if (!existing.label && label) existing.label = label;
      continue;
    }
    byAddress.set(address, {
      address,
      percentage: safePercentage,
      ...(label ? { label } : {}),
    });
  }
  return Array.from(byAddress.values());
}

export interface NormalizedGuardian {
  address: string;
  name?: string;
}

/** Normalizes a guardian list: trims addresses, drops blanks, de-duplicates. */
export function normalizeGuardians(
  guardians: readonly unknown[] | null | undefined,
): NormalizedGuardian[] {
  if (!Array.isArray(guardians)) return [];
  const seen = new Set<string>();
  const result: NormalizedGuardian[] = [];
  for (const raw of guardians) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const address = normalizeAddress(entry.address);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    const name = normalizeText(entry.name);
    result.push({ address, ...(name ? { name } : {}) });
  }
  return result;
}

export interface NormalizedAppRecord {
  id: string;
  version: number;
  updatedAtIso: string;
  payload: Record<string, unknown>;
}

/**
 * Normalizes a single app record: trims the id, coerces the version to a
 * non-negative integer, canonicalizes the timestamp and strips undefined
 * payload values. Returns null when the record has no usable id.
 */
export function normalizeAppRecord(raw: unknown): NormalizedAppRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Record<string, unknown>;
  const id = normalizeText(entry.id);
  if (!id) return null;
  const versionRaw = Number(entry.version);
  const version = Number.isFinite(versionRaw) && versionRaw >= 0 ? Math.floor(versionRaw) : 0;
  const updatedAtIso = normalizeTimestamp(entry.updatedAtIso) ?? new Date(0).toISOString();
  const payload: Record<string, unknown> = {};
  if (entry.payload && typeof entry.payload === 'object' && !Array.isArray(entry.payload)) {
    for (const [key, value] of Object.entries(entry.payload as Record<string, unknown>)) {
      if (value !== undefined) payload[key] = value;
    }
  }
  return { id, version, updatedAtIso, payload };
}

/**
 * Normalizes a batch of app records and removes duplicates by id, keeping the
 * highest version (ties broken by the newest timestamp).
 */
export function normalizeAppRecords(records: readonly unknown[] | null | undefined): NormalizedAppRecord[] {
  if (!Array.isArray(records)) return [];
  const byId = new Map<string, NormalizedAppRecord>();
  for (const raw of records) {
    const record = normalizeAppRecord(raw);
    if (!record) continue;
    const existing = byId.get(record.id);
    if (
      !existing ||
      record.version > existing.version ||
      (record.version === existing.version && record.updatedAtIso > existing.updatedAtIso)
    ) {
      byId.set(record.id, record);
    }
  }
  return Array.from(byId.values());
}
