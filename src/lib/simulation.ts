/**
 * App simulation (#1059): define a scenario, run it through a deterministic
 * simulation engine, and analyse the outcome.
 *
 * The engine is pure and clock-injected so scenarios replay identically in
 * tests and in the UI. It models the will lifecycle (check-in, trigger, grace,
 * release) on UTC epoch milliseconds, matching the contract's time model in
 * `deadlines.ts`.
 */
import { WillStatus } from '@sorowill/sdk';

import { estimateFee, type FeeBreakdown, type FeeOperation } from '@/lib/fees';

/** A single simulated action taken by a scenario actor. */
export type SimulationActionKind =
  | 'check_in'
  | 'emergency_check_in'
  | 'top_up'
  | 'trigger_will'
  | 'release_inheritance'
  | 'cancel_will';

export interface SimulationAction {
  /** Days after the scenario start when the action happens. */
  atDay: number;
  kind: SimulationActionKind;
  /** Amount in stroops for `top_up`; ignored otherwise. */
  amountStroops?: number;
}

export interface SimulationScenario {
  id: string;
  name: string;
  /** Starting balance in stroops. */
  initialBalanceStroops: number;
  checkinPeriodDays: number;
  gracePeriodDays: number;
  /** Days the scenario is simulated for. */
  horizonDays: number;
  actions: SimulationAction[];
}

export type SimulationEventKind =
  | 'check_in'
  | 'emergency_check_in'
  | 'top_up'
  | 'trigger'
  | 'grace_expired'
  | 'release'
  | 'cancel'
  | 'rejected';

export interface SimulationEvent {
  day: number;
  kind: SimulationEventKind;
  /** Human-readable explanation, e.g. why an action was rejected. */
  detail: string;
  balanceStroops: number;
  status: WillStatus;
}

export interface SimulationResult {
  scenarioId: string;
  events: SimulationEvent[];
  finalStatus: WillStatus;
  finalBalanceStroops: number;
  /** Total fees paid across accepted actions, in stroops. */
  totalFeesStroops: bigint;
  feeBreakdown: FeeBreakdown;
  /** True when the will was released to beneficiaries within the horizon. */
  released: boolean;
}

const MS_PER_DAY = 86_400_000;

const ACTION_FEE_OPERATION: Record<SimulationActionKind, FeeOperation> = {
  check_in: 'check_in',
  emergency_check_in: 'emergency_check_in',
  top_up: 'top_up',
  trigger_will: 'trigger_will',
  release_inheritance: 'release_inheritance',
  cancel_will: 'cancel_will',
};

/** Validates a scenario, returning plain-language problems (empty when valid). */
export function validateScenario(scenario: SimulationScenario): string[] {
  const problems: string[] = [];
  if (!scenario.id.trim()) problems.push('Scenario id is required.');
  if (!scenario.name.trim()) problems.push('Scenario name is required.');
  if (!Number.isFinite(scenario.initialBalanceStroops) || scenario.initialBalanceStroops < 0) {
    problems.push('Initial balance must be zero or greater.');
  }
  if (!Number.isInteger(scenario.checkinPeriodDays) || scenario.checkinPeriodDays < 1) {
    problems.push('Check-in period must be at least one day.');
  }
  if (!Number.isInteger(scenario.gracePeriodDays) || scenario.gracePeriodDays < 0) {
    problems.push('Grace period must be zero or more days.');
  }
  if (!Number.isFinite(scenario.horizonDays) || scenario.horizonDays <= 0) {
    problems.push('Horizon must be greater than zero days.');
  }
  for (const action of scenario.actions) {
    if (!Number.isFinite(action.atDay) || action.atDay < 0) {
      problems.push(`Action ${action.kind} has a negative day.`);
    }
    if (action.kind === 'top_up' && (!action.amountStroops || action.amountStroops <= 0)) {
      problems.push('Top-up actions need a positive amount.');
    }
  }
  return problems;
}

/**
 * Runs a scenario and returns the ordered event log plus the final state.
 * Actions are applied in day order; ties keep their declared order.
 */
export function runSimulation(scenario: SimulationScenario): SimulationResult {
  const start = 0;
  const events: SimulationEvent[] = [];
  let status: WillStatus = WillStatus.Active;
  let balance = scenario.initialBalanceStroops;
  let lastCheckinDay = 0;
  let triggerDay: number | null = null;
  let feesStroops = 0n;
  let feeOperations = 0;

  const ordered = scenario.actions
    .map((action, index) => ({ action, index }))
    .sort((a, b) => a.action.atDay - b.action.atDay || a.index - b.index);

  const push = (day: number, kind: SimulationEventKind, detail: string) => {
    events.push({ day, kind, detail, balanceStroops: balance, status });
  };

  const chargeFee = (kind: SimulationActionKind) => {
    const fee = estimateFee(1);
    feesStroops += fee.totalStroops;
    feeOperations += 1;
    return fee;
  };

  for (const { action } of ordered) {
    if (action.atDay > scenario.horizonDays) break;

    // Auto-trigger when the check-in deadline passes before this action.
    if (status === WillStatus.Active && action.atDay - lastCheckinDay > scenario.checkinPeriodDays) {
      status = WillStatus.Triggered;
      triggerDay = lastCheckinDay + scenario.checkinPeriodDays;
      push(triggerDay, 'trigger', 'Check-in deadline passed; will triggered.');
    }

    // Grace expiry is evaluated before the action at the same instant.
    if (
      status === WillStatus.Triggered &&
      triggerDay !== null &&
      action.atDay - triggerDay >= scenario.gracePeriodDays
    ) {
      push(triggerDay + scenario.gracePeriodDays, 'grace_expired', 'Grace period ended.');
    }

    switch (action.kind) {
      case 'check_in':
      case 'emergency_check_in': {
        if (status !== WillStatus.Active) {
          push(action.atDay, 'rejected', `${action.kind} rejected: will is not active.`);
          break;
        }
        chargeFee(action.kind);
        lastCheckinDay = action.atDay;
        push(action.atDay, action.kind, 'Owner checked in.');
        break;
      }
      case 'top_up': {
        if (status !== WillStatus.Active) {
          push(action.atDay, 'rejected', 'top_up rejected: will is not active.');
          break;
        }
        chargeFee('top_up');
        balance += action.amountStroops ?? 0;
        push(action.atDay, 'top_up', `Topped up by ${action.amountStroops ?? 0} stroops.`);
        break;
      }
      case 'trigger_will': {
        if (status !== WillStatus.Active) {
          push(action.atDay, 'rejected', 'trigger_will rejected: will is not active.');
          break;
        }
        chargeFee('trigger_will');
        status = WillStatus.Triggered;
        triggerDay = action.atDay;
        push(action.atDay, 'trigger', 'Will triggered by guardians.');
        break;
      }
      case 'release_inheritance': {
        const graceOver =
          status === WillStatus.Triggered &&
          triggerDay !== null &&
          action.atDay - triggerDay >= scenario.gracePeriodDays;
        if (!graceOver) {
          push(action.atDay, 'rejected', 'release_inheritance rejected: grace period not over.');
          break;
        }
        chargeFee('release_inheritance');
        status = WillStatus.Released;
        push(action.atDay, 'release', 'Inheritance released to beneficiaries.');
        break;
      }
      case 'cancel_will': {
        if (status !== WillStatus.Active) {
          push(action.atDay, 'rejected', 'cancel_will rejected: will is not active.');
          break;
        }
        chargeFee('cancel_will');
        status = WillStatus.Cancelled;
        push(action.atDay, 'cancel', 'Will cancelled by owner.');
        break;
      }
    }
  }

  // End-of-horizon state transitions.
  if (status === WillStatus.Active && scenario.horizonDays - lastCheckinDay > scenario.checkinPeriodDays) {
    status = WillStatus.Triggered;
    triggerDay = lastCheckinDay + scenario.checkinPeriodDays;
    push(triggerDay, 'trigger', 'Check-in deadline passed; will triggered.');
  }
  if (
    status === WillStatus.Triggered &&
    triggerDay !== null &&
    scenario.horizonDays - triggerDay >= scenario.gracePeriodDays
  ) {
    push(triggerDay + scenario.gracePeriodDays, 'grace_expired', 'Grace period ended.');
  }

  const feeBreakdown = estimateFee(Math.max(1, feeOperations));
  return {
    scenarioId: scenario.id,
    events,
    finalStatus: status,
    finalBalanceStroops: balance,
    totalFeesStroops: feesStroops,
    feeBreakdown,
    released: status === WillStatus.Released,
  };
}

export interface SimulationAnalysis {
  scenarioId: string;
  /** Number of actions the engine rejected. */
  rejectedActions: number;
  /** Days from scenario start until the will was released, or null. */
  daysToRelease: number | null;
  /** True when the will ended the horizon still active. */
  stillActive: boolean;
  /** Total fees in XLM. */
  totalFeesXlm: number;
  /** Plain-language summary of the outcome. */
  summary: string;
}

/** Summarises a simulation result for display. */
export function analyzeSimulation(result: SimulationResult): SimulationAnalysis {
  const rejectedActions = result.events.filter((e) => e.kind === 'rejected').length;
  const release = result.events.find((e) => e.kind === 'release');
  const daysToRelease = release ? release.day : null;
  const stillActive = result.finalStatus === WillStatus.Active;
  const totalFeesXlm = Number(result.totalFeesStroops) / 10_000_000;

  let summary: string;
  if (result.released) {
    summary = `Will released after ${daysToRelease} day(s) with ${rejectedActions} rejected action(s).`;
  } else if (stillActive) {
    summary = `Will remained active for the whole horizon with ${rejectedActions} rejected action(s).`;
  } else {
    summary = `Will ended as ${result.finalStatus} with ${rejectedActions} rejected action(s).`;
  }

  return {
    scenarioId: result.scenarioId,
    rejectedActions,
    daysToRelease,
    stillActive,
    totalFeesXlm,
    summary,
  };
}

/** Convenience: run and analyse a scenario in one call. */
export function simulateScenario(scenario: SimulationScenario): {
  result: SimulationResult;
  analysis: SimulationAnalysis;
} {
  const result = runSimulation(scenario);
  return { result, analysis: analyzeSimulation(result) };
}

/** Milliseconds in `days` days, for callers converting scenario days to instants. */
export function scenarioDayToMs(day: number, startMs = 0): number {
  return startMs + day * MS_PER_DAY;
}
