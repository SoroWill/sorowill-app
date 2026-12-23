import { describe, expect, it } from 'vitest';
import {
  OptimizationError,
  optimizeParameters,
  satisfiesConstraints,
  validateOptimizationResult,
  type OptimizationProblem,
} from './optimizer';

describe('optimizeParameters', () => {
  it('finds the minimum of a separable quadratic within bounds', () => {
    const problem: OptimizationProblem = {
      parameters: [
        { name: 'rateLimit', min: 10, max: 100 },
        { name: 'cacheTtl', min: 0, max: 60 },
      ],
      objective: ({ rateLimit, cacheTtl }) =>
        (rateLimit - 42) ** 2 + (cacheTtl - 17) ** 2,
    };

    const result = optimizeParameters(problem);

    expect(result.valid).toBe(true);
    expect(result.values.rateLimit).toBeCloseTo(42, 3);
    expect(result.values.cacheTtl).toBeCloseTo(17, 3);
    expect(result.score).toBeLessThan(1e-3);
  });

  it('clamps the optimum to the parameter bounds', () => {
    const problem: OptimizationProblem = {
      parameters: [{ name: 'feeMultiplier', min: 1, max: 5 }],
      objective: ({ feeMultiplier }) => (feeMultiplier - 10) ** 2,
    };

    const result = optimizeParameters(problem);

    expect(result.values.feeMultiplier).toBe(5);
  });

  it('respects linear constraints', () => {
    const problem: OptimizationProblem = {
      parameters: [
        { name: 'a', min: 0, max: 10 },
        { name: 'b', min: 0, max: 10 },
      ],
      objective: ({ a, b }) => (a - 8) ** 2 + (b - 8) ** 2,
      constraints: [{ coefficients: { a: 1, b: 1 }, limit: 10 }],
    };

    const result = optimizeParameters(problem);

    expect(result.valid).toBe(true);
    expect(satisfiesConstraints(result.values, problem.constraints)).toBe(true);
    expect(result.values.a + result.values.b).toBeLessThanOrEqual(10 + 1e-9);
    expect(result.score).toBeLessThan(20);
  });

  it('rejects an infeasible starting point', () => {
    const problem: OptimizationProblem = {
      parameters: [{ name: 'a', min: 0, max: 10, initial: 10 }],
      objective: ({ a }) => a,
      constraints: [{ coefficients: { a: 1 }, limit: 5 }],
    };

    expect(() => optimizeParameters(problem)).toThrow(OptimizationError);
  });

  it('rejects invalid problem definitions', () => {
    expect(() =>
      optimizeParameters({ parameters: [], objective: () => 0 }),
    ).toThrow(OptimizationError);
    expect(() =>
      optimizeParameters({
        parameters: [{ name: 'a', min: 5, max: 1 }],
        objective: () => 0,
      }),
    ).toThrow(OptimizationError);
  });

  it('validates results against the problem', () => {
    const problem: OptimizationProblem = {
      parameters: [{ name: 'a', min: 0, max: 10 }],
      objective: ({ a }) => a,
      constraints: [{ coefficients: { a: 1 }, limit: 5 }],
    };

    expect(
      validateOptimizationResult(
        { values: { a: 4 }, score: 4, iterations: 1, valid: true },
        problem,
      ),
    ).toEqual([]);

    const issues = validateOptimizationResult(
      { values: { a: 9 }, score: Number.NaN, iterations: 1, valid: false },
      problem,
    );
    expect(issues.length).toBeGreaterThan(0);
  });
});
