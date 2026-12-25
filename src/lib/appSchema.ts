/**
 * App schema validation (#1021).
 *
 * A tiny, dependency-free schema layer for the JSON documents the app persists in
 * `localStorage` and imports from files (address book, activity log, will templates,
 * will version history, beneficiary whitelist). Each schema describes the shape of a
 * value and reports every problem as a `SchemaIssue` with a dotted path, so callers can
 * show exactly what is wrong instead of silently dropping data.
 */
import { isValidStellarAddress } from '@/lib/guardianValidation';

export interface SchemaIssue {
  /** Dotted path to the offending value, e.g. `entries.0.address`; empty for the root. */
  path: string;
  message: string;
}

export type SchemaResult<T> =
  | { ok: true; value: T; issues: [] }
  | { ok: false; value: null; issues: SchemaIssue[] };

export interface Schema<T> {
  /** Validates an unknown value, collecting every issue found. */
  validate(value: unknown, path?: string): SchemaIssue[];
  /** Parses an unknown value into `T`, or reports the issues that prevented it. */
  parse(value: unknown): SchemaResult<T>;
}

const CONTRACT_ADDRESS = /^C[A-Z2-7]{55}$/;

function join(path: string, key: string | number): string {
  return path ? `${path}.${key}` : String(key);
}

function makeSchema<T>(
  validate: (value: unknown, path: string) => SchemaIssue[],
  coerce: (value: unknown) => T,
): Schema<T> {
  return {
    validate: (value, path = '') => validate(value, path),
    parse: (value) => {
      const issues = validate(value, '');
      if (issues.length > 0) return { ok: false, value: null, issues };
      return { ok: true, value: coerce(value), issues: [] };
    },
  };
}

export function string(options: { minLength?: number; maxLength?: number; pattern?: RegExp } = {}): Schema<string> {
  return makeSchema<string>(
    (value, path) => {
      if (typeof value !== 'string') return [{ path, message: 'Expected a string.' }];
      const issues: SchemaIssue[] = [];
      if (options.minLength !== undefined && value.length < options.minLength) {
        issues.push({ path, message: `Must be at least ${options.minLength} characters long.` });
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        issues.push({ path, message: `Must be at most ${options.maxLength} characters long.` });
      }
      if (options.pattern && !options.pattern.test(value)) {
        issues.push({ path, message: 'Has an invalid format.' });
      }
      return issues;
    },
    (value) => value as string,
  );
}

export function number(options: { integer?: boolean; min?: number; max?: number } = {}): Schema<number> {
  return makeSchema<number>(
    (value, path) => {
      if (typeof value !== 'number' || Number.isNaN(value)) return [{ path, message: 'Expected a number.' }];
      const issues: SchemaIssue[] = [];
      if (options.integer && !Number.isInteger(value)) {
        issues.push({ path, message: 'Expected a whole number.' });
      }
      if (options.min !== undefined && value < options.min) {
        issues.push({ path, message: `Must be at least ${options.min}.` });
      }
      if (options.max !== undefined && value > options.max) {
        issues.push({ path, message: `Must be at most ${options.max}.` });
      }
      return issues;
    },
    (value) => value as number,
  );
}

export function boolean(): Schema<boolean> {
  return makeSchema<boolean>(
    (value, path) => (typeof value === 'boolean' ? [] : [{ path, message: 'Expected a boolean.' }]),
    (value) => value as boolean,
  );
}

export function literal<const T extends string | number | boolean>(expected: T): Schema<T> {
  return makeSchema<T>(
    (value, path) => (value === expected ? [] : [{ path, message: `Expected ${JSON.stringify(expected)}.` }]),
    (value) => value as T,
  );
}

export function oneOf<const T extends readonly string[]>(values: T): Schema<T[number]> {
  return makeSchema<T[number]>(
    (value, path) =>
      typeof value === 'string' && (values as readonly string[]).includes(value)
        ? []
        : [{ path, message: `Expected one of: ${values.join(', ')}.` }],
    (value) => value as T[number],
  );
}

export function nullable<T>(inner: Schema<T>): Schema<T | null> {
  return makeSchema<T | null>(
    (value, path) => (value === null ? [] : inner.validate(value, path)),
    (value) => (value === null ? null : (value as T)),
  );
}

export function array<T>(item: Schema<T>, options: { minLength?: number; maxLength?: number } = {}): Schema<T[]> {
  return makeSchema<T[]>(
    (value, path) => {
      if (!Array.isArray(value)) return [{ path, message: 'Expected a list.' }];
      const issues: SchemaIssue[] = [];
      if (options.minLength !== undefined && value.length < options.minLength) {
        issues.push({ path, message: `Must contain at least ${options.minLength} items.` });
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        issues.push({ path, message: `Must contain at most ${options.maxLength} items.` });
      }
      value.forEach((entry, index) => {
        issues.push(...item.validate(entry, join(path, index)));
      });
      return issues;
    },
    (value) => value as T[],
  );
}

export function record<T>(valueSchema: Schema<T>): Schema<Record<string, T>> {
  return makeSchema<Record<string, T>>(
    (value, path) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return [{ path, message: 'Expected an object.' }];
      }
      const issues: SchemaIssue[] = [];
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        issues.push(...valueSchema.validate(entry, join(path, key)));
      }
      return issues;
    },
    (value) => value as Record<string, T>,
  );
}

export function object<S extends Record<string, Schema<unknown>>>(
  shape: S,
  options: { optional?: readonly (keyof S)[] } = {},
): Schema<{ [K in keyof S]: S[K] extends Schema<infer T> ? T : never }> {
  const optional = new Set<string>((options.optional ?? []) as string[]);
  return makeSchema(
    (value, path) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return [{ path, message: 'Expected an object.' }];
      }
      const source = value as Record<string, unknown>;
      const issues: SchemaIssue[] = [];
      for (const [key, schema] of Object.entries(shape)) {
        const entry = source[key];
        if (entry === undefined) {
          if (!optional.has(key)) issues.push({ path: join(path, key), message: 'This field is required.' });
          continue;
        }
        issues.push(...schema.validate(entry, join(path, key)));
      }
      return issues;
    },
    (value) => value as { [K in keyof S]: S[K] extends Schema<infer T> ? T : never },
  );
}

/** A Stellar account (`G…`) or contract (`C…`) address. */
export const stellarAddress = makeSchema<string>(
  (value, path) => {
    if (typeof value !== 'string') return [{ path, message: 'Expected an address string.' }];
    if (!isValidStellarAddress(value) && !CONTRACT_ADDRESS.test(value)) {
      return [{ path, message: 'Expected a valid Stellar address.' }];
    }
    return [];
  },
  (value) => value as string,
);

/** An ISO 8601 timestamp string that parses to a real date. */
export const isoDate = makeSchema<string>(
  (value, path) => {
    if (typeof value !== 'string') return [{ path, message: 'Expected an ISO date string.' }];
    if (Number.isNaN(Date.parse(value))) return [{ path, message: 'Expected a valid ISO date.' }];
    return [];
  },
  (value) => value as string,
);

/** Formats issues into one human-readable line per problem. */
export function formatSchemaIssues(issues: readonly SchemaIssue[]): string[] {
  return issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message));
}

/** Parses JSON text and validates it against `schema`, reporting malformed JSON as an issue. */
export function parseJsonWithSchema<T>(raw: string, schema: Schema<T>): SchemaResult<T> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, value: null, issues: [{ path: '', message: 'The value is not valid JSON.' }] };
  }
  return schema.parse(parsed);
}

/* -------------------------------------------------------------------------- */
/* App document schemas                                                       */
/* -------------------------------------------------------------------------- */

/** Address book entry, as stored in `sorowill:address-book:v1` (#888). */
export const addressBookEntrySchema = object({
  address: stellarAddress,
  label: string({ maxLength: 60 }),
  tags: array(string()),
  createdAt: isoDate,
  updatedAt: isoDate,
});

export const addressBookSchema = array(addressBookEntrySchema, { maxLength: 200 });

/** A single metadata value on an activity log entry: kept as plain text. */
export const metadataValueSchema = string();

/** Activity log entry, as stored in `sorowill:activity-log` (#894). */
export const activityEntrySchema = object(
  {
    id: string({ minLength: 1 }),
    timestamp: isoDate,
    action: oneOf([
      'wallet-connected',
      'wallet-disconnected',
      'wills-loaded',
      'wills-refreshed',
      'check-in',
      'will-exported',
      'activity-log-downloaded',
    ] as const),
    user: nullable(string()),
    detail: string(),
    metadata: record(metadataValueSchema),
  },
  { optional: ['metadata'] },
);

export const activityLogSchema = array(activityEntrySchema, { maxLength: 500 });

/** Will template, as stored in `sorowill:will-templates:v1` (#890). */
export const templateShareSchema = object({
  label: string({ minLength: 1 }),
  percentage: number({ integer: true, min: 1, max: 100 }),
});

export const willTemplateSchema = object(
  {
    id: string({ minLength: 1 }),
    name: string({ minLength: 1 }),
    description: string(),
    shares: array(templateShareSchema, { minLength: 1 }),
    checkinPeriodDays: number({ integer: true, min: 1 }),
    gracePeriodDays: number({ integer: true, min: 1 }),
    builtIn: boolean(),
  },
  { optional: ['builtIn'] },
);

export const willTemplatesSchema = array(willTemplateSchema, { maxLength: 20 });

/** Will version snapshot, as stored in `sorowill:will-versions:<id>` (#885). */
export const willVersionSchema = object({
  capturedAt: number({ min: 0 }),
  status: string(),
  balance: string(),
  checkinPeriodDays: number({ integer: true, min: 1 }),
  gracePeriodDays: number({ integer: true, min: 1 }),
  beneficiaries: array(object({ address: stellarAddress, percentage: number({ min: 0, max: 100 }) })),
  guardians: array(string()),
});

export const willVersionsSchema = array(willVersionSchema, { maxLength: 20 });

/** Beneficiary whitelist, as stored in `sorowill:beneficiary-whitelist` (#892). */
export const beneficiaryWhitelistSchema = array(string({ minLength: 1 }));
