import { createHash, timingSafeEqual } from "node:crypto";

/**
 * App integrity checks (#1029).
 *
 * Verifies that a payload (a will snapshot, an exported backup, a downloaded
 * asset manifest, ...) matches the checksum recorded for it, detects
 * corruption or tampering, and describes the recovery procedure to follow when
 * a mismatch is found.
 *
 * Checksums are SHA-256 over the canonical JSON encoding of the payload, so the
 * same logical value always produces the same digest regardless of key order.
 */

export const INTEGRITY_ALGORITHM = "sha256";
export const INTEGRITY_DIGEST_HEX_LENGTH = 64;

export type IntegrityStatus = "ok" | "corrupted" | "missing_checksum" | "malformed";

export type RecoveryAction =
  | "none"
  | "restore_from_backup"
  | "recompute_checksum"
  | "reject_payload";

export interface IntegrityManifest {
  algorithm: typeof INTEGRITY_ALGORITHM;
  checksum: string;
  byteLength: number;
}

export interface IntegrityCheckResult {
  status: IntegrityStatus;
  /** True only when the payload matches the expected checksum. */
  valid: boolean;
  expected: string | null;
  actual: string;
  /** Human-readable explanation, safe to surface in logs. */
  reason: string;
  recovery: RecoveryAction;
}

export interface RecoveryStep {
  order: number;
  action: RecoveryAction;
  description: string;
}

/** Deterministic JSON encoding: object keys sorted, no incidental whitespace. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);
  return `{${entries.join(",")}}`;
}

/** SHA-256 checksum of a string or of the canonical JSON of a value. */
export function computeChecksum(payload: string | unknown): string {
  const input = typeof payload === "string" ? payload : canonicalize(payload);
  return createHash(INTEGRITY_ALGORITHM).update(input, "utf8").digest("hex");
}

export function byteLengthOf(payload: string | unknown): number {
  const input = typeof payload === "string" ? payload : canonicalize(payload);
  return Buffer.byteLength(input, "utf8");
}

/** Builds the manifest stored alongside a payload so it can be verified later. */
export function createIntegrityManifest(payload: string | unknown): IntegrityManifest {
  return {
    algorithm: INTEGRITY_ALGORITHM,
    checksum: computeChecksum(payload),
    byteLength: byteLengthOf(payload),
  };
}

function isWellFormedChecksum(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === INTEGRITY_DIGEST_HEX_LENGTH &&
    /^[0-9a-f]+$/.test(value)
  );
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Verifies a payload against an expected checksum (or a full manifest).
 * Never throws: every failure mode is reported as a status plus a recovery
 * action so callers can decide whether to restore or reject.
 */
export function verifyIntegrity(
  payload: string | unknown,
  expected: string | IntegrityManifest | null | undefined,
): IntegrityCheckResult {
  const actual = computeChecksum(payload);
  const expectedChecksum =
    typeof expected === "string" ? expected : expected?.checksum ?? null;

  if (expectedChecksum === null || expectedChecksum === undefined || expectedChecksum === "") {
    return {
      status: "missing_checksum",
      valid: false,
      expected: null,
      actual,
      reason: "No checksum was recorded for this payload.",
      recovery: "recompute_checksum",
    };
  }

  if (!isWellFormedChecksum(expectedChecksum)) {
    return {
      status: "malformed",
      valid: false,
      expected: expectedChecksum,
      actual,
      reason: "The recorded checksum is not a valid SHA-256 hex digest.",
      recovery: "reject_payload",
    };
  }

  if (typeof expected === "object" && expected !== null) {
    const manifest = expected as IntegrityManifest;
    if (manifest.algorithm !== INTEGRITY_ALGORITHM) {
      return {
        status: "malformed",
        valid: false,
        expected: expectedChecksum,
        actual,
        reason: `Unsupported integrity algorithm: ${String(manifest.algorithm)}.`,
        recovery: "reject_payload",
      };
    }
    if (typeof manifest.byteLength === "number" && manifest.byteLength !== byteLengthOf(payload)) {
      return {
        status: "corrupted",
        valid: false,
        expected: expectedChecksum,
        actual,
        reason: "Payload length does not match the recorded manifest.",
        recovery: "restore_from_backup",
      };
    }
  }

  if (!constantTimeEquals(expectedChecksum, actual)) {
    return {
      status: "corrupted",
      valid: false,
      expected: expectedChecksum,
      actual,
      reason: "Payload checksum does not match the recorded checksum.",
      recovery: "restore_from_backup",
    };
  }

  return {
    status: "ok",
    valid: true,
    expected: expectedChecksum,
    actual,
    reason: "Payload matches the recorded checksum.",
    recovery: "none",
  };
}

/** Convenience predicate for callers that only need a boolean. */
export function isPayloadIntact(
  payload: string | unknown,
  expected: string | IntegrityManifest | null | undefined,
): boolean {
  return verifyIntegrity(payload, expected).valid;
}

/**
 * Ordered recovery procedure for a failed integrity check. The steps are
 * advisory: callers execute them (restore the last known-good backup, then
 * recompute and persist a fresh checksum) and log the outcome.
 */
export function getRecoveryProcedure(result: IntegrityCheckResult): RecoveryStep[] {
  if (result.valid) return [];

  switch (result.recovery) {
    case "restore_from_backup":
      return [
        {
          order: 1,
          action: "restore_from_backup",
          description: "Discard the corrupted payload and restore the last verified backup.",
        },
        {
          order: 2,
          action: "recompute_checksum",
          description: "Recompute the checksum of the restored payload and persist it.",
        },
        {
          order: 3,
          action: "none",
          description: "Re-run the integrity check to confirm the restored payload is intact.",
        },
      ];
    case "recompute_checksum":
      return [
        {
          order: 1,
          action: "recompute_checksum",
          description: "Compute a checksum for the payload and store it with the record.",
        },
        {
          order: 2,
          action: "none",
          description: "Re-run the integrity check to confirm the payload is intact.",
        },
      ];
    default:
      return [
        {
          order: 1,
          action: "reject_payload",
          description: "Reject the payload and refuse to act on it until a valid checksum is supplied.",
        },
      ];
  }
}

/**
 * Verifies a payload and, when it is corrupted, returns the recovery steps to
 * run. `restore` is invoked with the recovery procedure so callers can wire in
 * their own backup source without this module knowing about storage.
 */
export function verifyAndRecover<T>(
  payload: T,
  expected: string | IntegrityManifest | null | undefined,
  restore?: (steps: RecoveryStep[]) => T | null,
): { result: IntegrityCheckResult; recovered: T | null; steps: RecoveryStep[] } {
  const result = verifyIntegrity(payload, expected);
  if (result.valid) {
    return { result, recovered: payload, steps: [] };
  }
  const steps = getRecoveryProcedure(result);
  const recovered = result.recovery === "restore_from_backup" && restore ? restore(steps) : null;
  return { result, recovered, steps };
}
