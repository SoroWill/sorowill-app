import { describe, expect, it } from 'vitest';
import { WillStatus } from '@sorowill/sdk';

import {
  analyzeSimulation,
  runSimulation,
  simulateScenario,
  validateScenario,
  type SimulationScenario,
} from './simulation';

function scenario(overrides: Partial<SimulationScenario> = {}): SimulationScenario {
  return {
    id: 's1',
    name: 'Default scenario',
    initialBalanceStroops: 1_000_000,
    checkinPeriodDays: 30,
    gracePeriodDays: 7,
    horizonDays: 60,
    actions: [],
    ...overrides,
  };
}

describe('validateScenario', () => {
  it('accepts a well-formed scenario', () => {
    expect(validateScenario(scenario())).toEqual([]);
  });

  it('reports missing id, name and bad periods', () => {
    const problems = validateScenario(
      scenario({ id: ' ', name: '', checkinPeriodDays: 0, gracePeriodDays: -1, horizonDays: 0 }),
    );
    expect(problems.length).toBeGreaterThanOrEqual(5);
  });

  it('requires a positive amount for top-ups', () => {
    const problems = validateScenario(
      scenario({ actions: [{ atDay: 1, kind: 'top_up', amountStroops: 0 }] }),
    );
    expect(problems).toContain('Top-up actions need a positive amount.');
  });
});

describe('runSimulation', () => {
  it('keeps the will active when the owner checks in on time', () => {
    const result = runSimulation(
      scenario({
        horizonDays: 60,
        actions: [
          { atDay: 20, kind: 'check_in' },
          { atDay: 40, kind: 'check_in' },
        ],
      }),
    );
    expect(result.finalStatus).toBe(WillStatus.Active);
    expect(result.released).toBe(false);
    expect(result.events.filter((e) => e.kind === 'rejected')).toHaveLength(0);
  });

  it('triggers the will when the check-in deadline passes', () => {
    const result = runSimulation(scenario({ horizonDays: 40 }));
    expect(result.finalStatus).toBe(WillStatus.Triggered);
    expect(result.events.some((e) => e.kind === 'trigger' && e.day === 30)).toBe(true);
  });

  it('releases inheritance only after the grace period', () => {
    const early = runSimulation(
      scenario({
        horizonDays: 40,
        actions: [{ atDay: 32, kind: 'release_inheritance' }],
      }),
    );
    expect(early.finalStatus).toBe(WillStatus.Triggered);
    expect(early.events.some((e) => e.kind === 'rejected')).toBe(true);

    const onTime = runSimulation(
      scenario({
        horizonDays: 40,
        actions: [{ atDay: 37, kind: 'release_inheritance' }],
      }),
    );
    expect(onTime.finalStatus).toBe(WillStatus.Released);
    expect(onTime.released).toBe(true);
  });

  it('adds top-ups to the balance and charges fees', () => {
    const result = runSimulation(
      scenario({ actions: [{ atDay: 5, kind: 'top_up', amountStroops: 500 }] }),
    );
    expect(result.finalBalanceStroops).toBe(1_000_500);
    expect(result.totalFeesStroops).toBeGreaterThan(0n);
  });

  it('rejects actions once the will is cancelled', () => {
    const result = runSimulation(
      scenario({
        actions: [
          { atDay: 1, kind: 'cancel_will' },
          { atDay: 2, kind: 'check_in' },
        ],
      }),
    );
    expect(result.finalStatus).toBe(WillStatus.Cancelled);
    expect(result.events.some((e) => e.kind === 'rejected')).toBe(true);
  });
});

describe('analyzeSimulation', () => {
  it('summarises a released will with days to release', () => {
    const { analysis } = simulateScenario(
      scenario({
        horizonDays: 40,
        actions: [{ atDay: 37, kind: 'release_inheritance' }],
      }),
    );
    expect(analysis.daysToRelease).toBe(37);
    expect(analysis.stillActive).toBe(false);
    expect(analysis.summary).toContain('released');
  });

  it('counts rejected actions', () => {
    const result = runSimulation(
      scenario({ actions: [{ atDay: 1, kind: 'release_inheritance' }] }),
    );
    expect(analyzeSimulation(result).rejectedActions).toBe(1);
  });
});
