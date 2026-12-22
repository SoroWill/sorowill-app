/**
 * App format transformation (#1024): converts a will between the app's
 * interchange formats (JSON, CSV, iCalendar) and maps/validates the data so
 * imports from other tools can be normalised before use.
 *
 * Every entry point is total: invalid input is reported as issues rather than
 * thrown, so callers can show exactly what to fix.
 */
import { isValidAmount } from '@/lib/amount';
import { isValidStellarAddress } from '@/lib/guardianValidation';
import { isValidContractAddress, isValidWillId } from '@/lib/willId';

export type TransformFormat = 'json' | 'csv' | 'ics';

export interface TransformBeneficiary {
  address: string;
  percentage: number;
  label?: string;
}

/** The canonical, format-independent shape every conversion maps to and from. */
export interface TransformWill {
  id: string;
  owner: string;
  token: string;
  amount: string;
  checkinPeriodDays: number;
  gracePeriodDays: number;
  beneficiaries: TransformBeneficiary[];
  guardians: string[];
}

export interface TransformIssue {
  /** Field path, e.g. `beneficiaries[0].address`; empty for whole-document problems. */
  field: string;
  message: string;
}

export interface TransformResult {
  will: TransformWill | null;
  issues: TransformIssue[];
}

const CSV_HEADER = 'id,owner,token,amount,checkinPeriodDays,gracePeriodDays,beneficiaries,guardians';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toPositiveInt(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : null;
}

function splitList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value
      .split(/[;|]/)
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

function parseBeneficiaries(value: unknown): TransformBeneficiary[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(';').map((part) => {
          const [address = '', percentage = '', label = ''] = part.split(':');
          return { address, percentage, label };
        })
      : [];
  return raw.map((item) => {
    const obj = isRecord(item) ? item : {};
    const percentage = Number(obj.percentage);
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined;
    return {
      address: String(obj.address ?? '').trim().toUpperCase(),
      percentage: Number.isFinite(percentage) ? percentage : NaN,
      ...(label ? { label } : {}),
    };
  });
}

/** Maps an arbitrary parsed object (JSON or CSV row) onto the canonical shape. */
export function mapToTransformWill(input: unknown): TransformWill {
  const obj = isRecord(input) ? input : {};
  return {
    id: String(obj.id ?? obj.willId ?? '').trim(),
    owner: String(obj.owner ?? obj.ownerAddress ?? '').trim().toUpperCase(),
    token: String(obj.token ?? obj.tokenAddress ?? '').trim().toUpperCase(),
    amount: String(obj.amount ?? obj.balance ?? '').trim(),
    checkinPeriodDays: toPositiveInt(obj.checkinPeriodDays ?? obj.checkin) ?? 0,
    gracePeriodDays: toPositiveInt(obj.gracePeriodDays ?? obj.grace) ?? 0,
    beneficiaries: parseBeneficiaries(obj.beneficiaries),
    guardians: splitList(obj.guardians).map((g) => g.toUpperCase()),
  };
}

/** Validates a mapped will; returns [] when it is safe to use. */
export function validateTransformWill(will: TransformWill): TransformIssue[] {
  const issues: TransformIssue[] = [];
  if (!isValidWillId(will.id)) issues.push({ field: 'id', message: 'Will id must be a numeric string.' });
  if (!isValidStellarAddress(will.owner)) {
    issues.push({ field: 'owner', message: 'Owner must be a valid Stellar G-address.' });
  }
  if (!isValidContractAddress(will.token)) {
    issues.push({ field: 'token', message: 'Token must be a valid contract C-address.' });
  }
  if (!isValidAmount(will.amount)) {
    issues.push({ field: 'amount', message: 'Amount must be a positive decimal number.' });
  }
  if (!Number.isInteger(will.checkinPeriodDays) || will.checkinPeriodDays < 1) {
    issues.push({ field: 'checkinPeriodDays', message: 'Check-in period must be at least 1 day.' });
  }
  if (!Number.isInteger(will.gracePeriodDays) || will.gracePeriodDays < 1) {
    issues.push({ field: 'gracePeriodDays', message: 'Grace period must be at least 1 day.' });
  }
  if (will.beneficiaries.length === 0) {
    issues.push({ field: 'beneficiaries', message: 'At least one beneficiary is required.' });
  }
  const seen = new Set<string>();
  let total = 0;
  will.beneficiaries.forEach((b, i) => {
    if (!isValidStellarAddress(b.address)) {
      issues.push({ field: `beneficiaries[${i}].address`, message: 'Beneficiary must be a valid Stellar G-address.' });
    }
    if (seen.has(b.address)) {
      issues.push({ field: `beneficiaries[${i}].address`, message: 'Duplicate beneficiary address.' });
    }
    seen.add(b.address);
    if (!Number.isInteger(b.percentage) || b.percentage < 1 || b.percentage > 100) {
      issues.push({ field: `beneficiaries[${i}].percentage`, message: 'Percentage must be a whole number from 1 to 100.' });
    } else {
      total += b.percentage;
    }
  });
  if (will.beneficiaries.length > 0 && total !== 100) {
    issues.push({ field: 'beneficiaries', message: `Percentages must add up to 100% (currently ${total}%).` });
  }
  will.guardians.forEach((g, i) => {
    if (!isValidStellarAddress(g)) {
      issues.push({ field: `guardians[${i}]`, message: 'Guardian must be a valid Stellar G-address.' });
    }
  });
  return issues;
}

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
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
  return fields.map((f) => f.trim());
}

/** Serialises a will to the requested format. */
export function serializeWill(will: TransformWill, format: TransformFormat): string {
  if (format === 'csv') {
    const beneficiaries = will.beneficiaries
      .map((b) => `${b.address}:${b.percentage}${b.label ? `:${b.label}` : ''}`)
      .join(';');
    const row = [
      will.id,
      will.owner,
      will.token,
      will.amount,
      String(will.checkinPeriodDays),
      String(will.gracePeriodDays),
      beneficiaries,
      will.guardians.join(';'),
    ].map(csvEscape);
    return `${CSV_HEADER}\n${row.join(',')}\n`;
  }
  if (format === 'ics') {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SoroWill//Will transform//EN',
      'BEGIN:VEVENT',
      `UID:will-${will.id}@sorowill`,
      `SUMMARY:Will #${will.id} (${will.amount})`,
      `DESCRIPTION:Owner ${will.owner}; check-in every ${will.checkinPeriodDays}d; grace ${will.gracePeriodDays}d`,
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return `${lines.join('\r\n')}\r\n`;
  }
  return JSON.stringify(will, null, 2);
}

/** Parses text in `format` into the canonical shape, then validates it. */
export function parseWill(text: string, format: TransformFormat): TransformResult {
  let raw: unknown;
  if (format === 'json') {
    try {
      raw = JSON.parse(text);
    } catch {
      return { will: null, issues: [{ field: '', message: 'The input is not valid JSON.' }] };
    }
  } else if (format === 'csv') {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
    if (lines.length === 0) {
      return { will: null, issues: [{ field: '', message: 'The CSV input is empty.' }] };
    }
    const start = /^id$/i.test(splitCsvLine(lines[0])[0] ?? '') ? 1 : 0;
    const row = lines[start];
    if (!row) {
      return { will: null, issues: [{ field: '', message: 'The CSV input has no data row.' }] };
    }
    const [id, owner, token, amount, checkin, grace, beneficiaries, guardians] = splitCsvLine(row);
    raw = {
      id,
      owner,
      token,
      amount,
      checkinPeriodDays: checkin,
      gracePeriodDays: grace,
      beneficiaries,
      guardians,
    };
  } else {
    const summary = /SUMMARY:(.*)/.exec(text)?.[1]?.trim() ?? '';
    const id = /Will #(\d+)/.exec(summary)?.[1] ?? '';
    const description = /DESCRIPTION:(.*)/.exec(text)?.[1] ?? '';
    const owner = /Owner ([A-Z2-7]+)/.exec(description)?.[1] ?? '';
    const checkin = /check-in every (\d+)d/.exec(description)?.[1];
    const grace = /grace (\d+)d/.exec(description)?.[1];
    raw = {
      id,
      owner,
      token: '',
      amount: '',
      checkinPeriodDays: checkin,
      gracePeriodDays: grace,
      beneficiaries: [],
      guardians: [],
    };
  }
  const will = mapToTransformWill(raw);
  const issues = validateTransformWill(will);
  return { will: issues.length === 0 ? will : null, issues };
}

/** Converts `text` from one format to another, validating the mapped data. */
export function transformWill(
  text: string,
  from: TransformFormat,
  to: TransformFormat,
): { output: string | null; issues: TransformIssue[] } {
  const { will, issues } = parseWill(text, from);
  if (!will) return { output: null, issues };
  return { output: serializeWill(will, to), issues: [] };
}
