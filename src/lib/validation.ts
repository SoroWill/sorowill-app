import { normalizeWalletNetwork } from "@/lib/freighter";

/**
 * The networks SoroWill supports. Kept as a string union so callers can pass
 * either the app's configured network or a raw wallet network value.
 */
export type SoroWillNetwork = "PUBLIC" | "TESTNET" | "FUTURENET" | "STANDALONE";

export interface NetworkMismatchResult {
  mismatched: boolean;
  connectedNetwork: string | null;
  expectedNetwork: SoroWillNetwork;
}

/**
 * Normalizes an arbitrary wallet network value into a canonical network name.
 * Returns null when the value cannot be resolved to a known network.
 */
function normalizeToKnownNetwork(
  network: string | null | undefined
): SoroWillNetwork | null {
  if (!network) {
    return null;
  }

  const normalized = normalizeWalletNetwork(network);

  if (!normalized) {
    return null;
  }

  const upper = normalized.toUpperCase();

  switch (upper) {
    case "PUBLIC":
    case "MAINNET":
    case "PUBLIC_NETWORK":
      return "PUBLIC";
    case "TESTNET":
    case "TEST_NETWORK":
      return "TESTNET";
    case "FUTURENET":
    case "FUTURE_NETWORK":
      return "FUTURENET";
    case "STANDALONE":
    case "STANDALONE_NETWORK":
      return "STANDALONE";
    default:
      return null;
  }
}

/**
 * Determines whether the connected wallet network matches the expected app
 * network. A mismatch is reported when no wallet network is available or when
 * the wallet network differs from the expected network.
 */
export function getNetworkMismatch(
  connectedNetwork: string | null | undefined,
  expectedNetwork: SoroWillNetwork
): NetworkMismatchResult {
  const normalizedConnected = normalizeToKnownNetwork(connectedNetwork);
  const normalizedExpected = normalizeToKnownNetwork(expectedNetwork) ?? expectedNetwork;

  const mismatched =
    normalizedConnected === null || normalizedConnected !== normalizedExpected;

  return {
    mismatched,
    connectedNetwork: normalizedConnected,
    expectedNetwork: normalizedExpected,
  };
}

/**
 * Convenience predicate so submit buttons can gate on network mismatch.
 */
export function isTransactionBlockedByNetworkMismatch(
  connectedNetwork: string | null | undefined,
  expectedNetwork: SoroWillNetwork
): boolean {
  return getNetworkMismatch(connectedNetwork, expectedNetwork).mismatched;
}

/**
 * Returns a clear, user-facing message describing the network mismatch and
 * suggesting the user switch their Freighter wallet to the expected network.
 */
export function getNetworkMismatchMessage(
  connectedNetwork: string | null | undefined,
  expectedNetwork: SoroWillNetwork
): string {
  const { mismatched, connectedNetwork: normalizedConnected, expectedNetwork: normalizedExpected } =
    getNetworkMismatch(connectedNetwork, expectedNetwork);

  if (!mismatched) {
    return "";
  }

  if (!normalizedConnected) {
    return `We couldn't detect your Freighter wallet network. Please connect your wallet and switch it to the ${normalizedExpected} network to continue.`;
  }

  return `Your Freighter wallet is connected to the ${normalizedConnected} network, but SoroWill requires the ${normalizedExpected} network. Please switch your Freighter wallet to the ${normalizedExpected} network to continue.`;
}

export interface DetectedNetworkMismatch {
  /** The network the app is configured for (e.g. `testnet`). */
  appNetwork: string;
  /** The network the wallet reported. */
  walletNetwork: string;
}

/**
 * Compares the app's configured network with the one the wallet reports, for
 * the mismatch banner. Returns `null` when the wallet network is unknown (so a
 * disconnected wallet does not raise a banner) or when they agree.
 *
 * `appNetwork` accepts both the app's own values (`testnet`/`mainnet`) and the
 * canonical names (`TESTNET`/`PUBLIC`).
 */
/**
 * Canonicalises a network name for comparison. Unknown names are returned
 * uppercased rather than discarded, so the banner can still name a wallet on a
 * network this app does not know about (e.g. `FUTURENET`).
 */
function canonicalNetwork(network: string): string {
  switch (network.trim().toUpperCase()) {
    case "PUBLIC":
    case "MAINNET":
    case "PUBLIC_NETWORK":
      return "PUBLIC";
    case "TESTNET":
    case "TEST_NETWORK":
      return "TESTNET";
    default:
      return network.trim().toUpperCase();
  }
}

export function detectNetworkMismatch(
  appNetwork: string,
  walletNetwork: string | null | undefined,
): DetectedNetworkMismatch | null {
  const rawWallet = (walletNetwork ?? "").trim();
  if (!rawWallet) return null;

  const app = canonicalNetwork(appNetwork ?? "");
  const wallet = canonicalNetwork(rawWallet);

  if (!app || app === wallet) return null;
  return { appNetwork, walletNetwork: rawWallet };
}

// ---------------------------------------------------------------------------
// Validation rules engine (#1026)
// ---------------------------------------------------------------------------

/** Severity of a validation issue. `error` blocks submission, `warning` does not. */
export type ValidationSeverity = "error" | "warning";

/** A single problem reported by a rule. */
export interface ValidationIssue {
  /** Stable identifier of the rule that produced the issue. */
  ruleId: string;
  /** Dotted path of the offending value, e.g. `beneficiaries.0.address`. */
  path: string;
  /** Human-readable, user-safe description of the problem. */
  message: string;
  severity: ValidationSeverity;
}

/** A rule definition: a named predicate over a value plus the message it reports. */
export interface ValidationRule<T = unknown> {
  id: string;
  /** Defaults to `error`. */
  severity?: ValidationSeverity;
  /** Returns true when the value is valid. */
  validate: (value: T, context: ValidationContext) => boolean;
  /** Message reported when `validate` returns false. */
  message: string | ((value: T, context: ValidationContext) => string);
  /** Optional path override; defaults to the path the rule is applied at. */
  path?: string;
}

/** Context handed to rules while a value is being validated. */
export interface ValidationContext {
  /** Path of the value currently being validated. */
  path: string;
  /** The whole object being validated, when there is one. */
  root: unknown;
}

/** Result of executing a set of rules. */
export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  /** Issues with `severity: 'error'`. */
  errors: ValidationIssue[];
  /** Issues with `severity: 'warning'`. */
  warnings: ValidationIssue[];
}

/** A rule bound to a path, ready to be executed. */
export interface BoundRule<T = unknown> {
  rule: ValidationRule<T>;
  path: string;
}

/** A reusable collection of rules that can be executed against a value. */
export interface ValidationEngine {
  /** Adds a rule and returns the engine so calls can be chained. */
  add<T>(rule: ValidationRule<T>, path?: string): ValidationEngine;
  /** Adds several rules at once. */
  addAll(rules: readonly ValidationRule<unknown>[], path?: string): ValidationEngine;
  /** Executes every rule against `value` and reports the issues found. */
  validate(value: unknown, path?: string): ValidationResult;
  /** The rules currently registered, in insertion order. */
  rules(): readonly BoundRule[];
}

function toMessage<T>(rule: ValidationRule<T>, value: T, context: ValidationContext): string {
  return typeof rule.message === "function" ? rule.message(value, context) : rule.message;
}

function buildResult(issues: ValidationIssue[]): ValidationResult {
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  return { valid: errors.length === 0, issues, errors, warnings };
}

/**
 * Creates a validation engine. Rules are executed in the order they were added;
 * a rule that throws is reported as an issue instead of aborting the run.
 */
export function createValidationEngine(): ValidationEngine {
  const bound: BoundRule[] = [];

  const engine: ValidationEngine = {
    add<T>(rule: ValidationRule<T>, path = "") {
      bound.push({ rule: rule as ValidationRule, path });
      return engine;
    },
    addAll(rules, path = "") {
      for (const rule of rules) {
        bound.push({ rule, path });
      }
      return engine;
    },
    validate(value: unknown, path = "") {
      const issues: ValidationIssue[] = [];
      for (const entry of bound) {
        const issuePath = entry.path || path;
        const context: ValidationContext = { path: issuePath, root: value };
        const rule = entry.rule;
        let ok: boolean;
        try {
          ok = rule.validate(value, context);
        } catch {
          ok = false;
        }
        if (!ok) {
          issues.push({
            ruleId: rule.id,
            path: rule.path ?? issuePath,
            message: toMessage(rule, value, context),
            severity: rule.severity ?? "error",
          });
        }
      }
      return buildResult(issues);
    },
    rules() {
      return bound;
    },
  };

  return engine;
}

/** Executes a list of rules against a single value without building an engine. */
export function runRules<T>(
  rules: readonly ValidationRule<T>[],
  value: T,
  path = "",
): ValidationResult {
  const engine = createValidationEngine();
  engine.addAll(rules as readonly ValidationRule<unknown>[], path);
  return engine.validate(value, path);
}

/** Convenience helper: a rule that requires a non-empty string. */
export function requiredRule(id = "required", message = "This field is required."): ValidationRule<unknown> {
  return {
    id,
    message,
    validate: (value) =>
      value !== null &&
      value !== undefined &&
      !(typeof value === "string" && value.trim() === "") &&
      !(Array.isArray(value) && value.length === 0),
  };
}

/** Convenience helper: a rule that requires a string no longer than `max`. */
export function maxLengthRule(max: number, id = "max_length"): ValidationRule<string> {
  return {
    id,
    message: `Must be at most ${max} characters.`,
    validate: (value) => typeof value === "string" && value.length <= max,
  };
}

/** Convenience helper: a rule that requires a string at least `min` characters long. */
export function minLengthRule(min: number, id = "min_length"): ValidationRule<string> {
  return {
    id,
    message: `Must be at least ${min} characters.`,
    validate: (value) => typeof value === "string" && value.length >= min,
  };
}

/** Convenience helper: a rule that requires a value matching `pattern`. */
export function patternRule(pattern: RegExp, id = "pattern", message = "Invalid format."): ValidationRule<string> {
  return {
    id,
    message,
    validate: (value) => typeof value === "string" && pattern.test(value),
  };
}

/** Convenience helper: a rule that requires a finite number within `[min, max]`. */
export function rangeRule(
  min: number,
  max: number,
  id = "range",
  message = `Must be between ${min} and ${max}.`,
): ValidationRule<number> {
  return {
    id,
    message,
    validate: (value) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max,
  };
}

/** Convenience helper: a rule that requires a value to be one of `allowed`. */
export function oneOfRule<T>(
  allowed: readonly T[],
  id = "one_of",
  message = "Value is not allowed.",
): ValidationRule<T> {
  return {
    id,
    message,
    validate: (value) => allowed.includes(value),
  };
}

/** Convenience helper: a rule that requires a value to satisfy `predicate`. */
export function customRule<T>(
  predicate: (value: T) => boolean,
  message: string,
  id = "custom",
): ValidationRule<T> {
  return { id, message, validate: (value) => predicate(value) };
}

/**
 * Validates an object field by field. `schema` maps each field name to the
 * rules that apply to it; issues are reported with the field name as the path.
 */
export function validateObject<T extends Record<string, unknown>>(
  schema: { [K in keyof T]?: readonly ValidationRule<unknown>[] },
  value: T,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(schema) as (keyof T)[]) {
    const rules = schema[key];
    if (!rules) continue;
    const fieldValue = value[key];
    for (const rule of rules) {
      const context: ValidationContext = { path: String(key), root: value };
      let ok: boolean;
      try {
        ok = rule.validate(fieldValue, context);
      } catch {
        ok = false;
      }
      if (!ok) {
        issues.push({
          ruleId: rule.id,
          path: rule.path ?? String(key),
          message: toMessage(rule, fieldValue, context),
          severity: rule.severity ?? "error",
        });
      }
    }
  }
  return buildResult(issues);
}
