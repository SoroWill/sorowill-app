import { isValidAmount } from '@/lib/amount';
import { isFederatedAddress } from '@/lib/federated';
import { validateGuardians } from '@/lib/guardianValidation';
import { isValidContractAddress } from '@/lib/willId';
import type { WillStepData } from '@/lib/willStepValidation';

/** Severity of a constraint violation. */
export type ConstraintSeverity = 'error' | 'warning';

/** A single rule the app enforces on will data. */
export interface AppConstraint {
  id: string;
  description: string;
  severity: ConstraintSeverity;
  /** Returns true when the data satisfies the constraint. */
  check: (data: WillStepData) => boolean;
}

/** A constraint that the given data violates. */
export interface ConstraintViolation {
  constraintId: string;
  description: string;
  severity: ConstraintSeverity;
  message: string;
}

/** Result of checking all constraints against a set of will data. */
export interface ConstraintReport {
  ok: boolean;
  violations: ConstraintViolation[];
}

/** The constraints the app enforces on will data (#1027). */
export const APP_CONSTRAINTS: readonly AppConstraint[] = [
  {
    id: 'token-address',
    description: 'Token must be a valid contract address.',
    severity: 'error',
    check: (d) => isValidContractAddress(d.token.trim()),
  },
  {
    id: 'amount-positive',
    description: 'Amount must be greater than zero.',
    severity: 'error',
    check: (d) => isValidAmount(d.amount) && Number(d.amount) > 0,
  },
  {
    id: 'beneficiaries-present',
    description: 'At least one beneficiary is required.',
    severity: 'error',
    check: (d) => d.beneficiaries.length > 0,
  },
  {
    id: 'beneficiary-addresses',
    description: 'Every beneficiary needs a non-federated address.',
    severity: 'error',
    check: (d) =>
      d.beneficiaries.every((b) => b.address.trim() !== '' && !isFederatedAddress(b.address)),
  },
  {
    id: 'checkin-period',
    description: 'Check-in period must be a whole number of days within the safe window.',
    severity: 'error',
    check: (d) =>
      Number.isInteger(d.checkinPeriodDays) &&
      d.checkinPeriodDays > 0 &&
      d.checkinPeriodDays <= d.safeCheckinWindowDays,
  },
  {
    id: 'grace-period',
    description: 'Grace period must be a whole number of days no longer than the check-in period.',
    severity: 'error',
    check: (d) =>
      Number.isInteger(d.gracePeriodDays) &&
      d.gracePeriodDays > 0 &&
      d.gracePeriodDays <= d.checkinPeriodDays,
  },
  {
    id: 'guardians',
    description: 'Guardians must be valid and not the owner.',
    severity: 'error',
    check: (d) => {
      const { rowErrors, topError } = validateGuardians(d.guardians, d.ownerAddress, d.network);
      return topError === null && rowErrors.every((e) => e === '');
    },
  },
];

/** Human-readable message for a violated constraint. */
function violationMessage(constraint: AppConstraint, data: WillStepData): string {
  switch (constraint.id) {
    case 'token-address':
      return 'Enter a valid token contract address (it starts with C and is 56 characters long).';
    case 'amount-positive':
      return 'Enter an amount greater than zero.';
    case 'beneficiaries-present':
      return 'Add at least one beneficiary.';
    case 'beneficiary-addresses':
      return 'Every beneficiary needs a valid, non-federated address.';
    case 'checkin-period':
      return `Check-in period must be a whole number of days between 1 and ${data.safeCheckinWindowDays}.`;
    case 'grace-period':
      return 'Grace period must be a whole number of days no longer than the check-in period.';
    case 'guardians': {
      const { rowErrors, topError } = validateGuardians(data.guardians, data.ownerAddress, data.network);
      return topError ?? rowErrors.find((e) => e !== '') ?? 'Guardians are invalid.';
    }
    default:
      return constraint.description;
  }
}

/** Detects every constraint the given will data violates. */
export function detectConstraintViolations(data: WillStepData): ConstraintViolation[] {
  const violations: ConstraintViolation[] = [];
  for (const constraint of APP_CONSTRAINTS) {
    if (!constraint.check(data)) {
      violations.push({
        constraintId: constraint.id,
        description: constraint.description,
        severity: constraint.severity,
        message: violationMessage(constraint, data),
      });
    }
  }
  return violations;
}

/** Builds a report of all constraint violations for the given will data. */
export function checkAppConstraints(data: WillStepData): ConstraintReport {
  const violations = detectConstraintViolations(data);
  return { ok: violations.length === 0, violations };
}

/** Formats a report as a plain-text summary suitable for logs or UI. */
export function formatConstraintReport(report: ConstraintReport): string {
  if (report.ok) return 'All app constraints satisfied.';
  return report.violations
    .map((v) => `[${v.severity}] ${v.constraintId}: ${v.message}`)
    .join('\n');
}
