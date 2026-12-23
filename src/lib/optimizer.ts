/**
 * App parameter optimization (#1060).
 *
 * A small, dependency-free constrained optimizer for numeric app parameters
 * (rate limits, fee multipliers, cache TTLs, ...). It minimises a caller-supplied
 * objective subject to box constraints (`min`/`max` per parameter) and optional
 * linear constraints (`sum(coeff * x) <= limit`), using projected coordinate
 * descent with a shrinking step size. Every result is validated before it is
 * returned so callers never receive an out-of-bounds or constraint-violating
 * parameter set.
 */

export interface ParameterSpec {
  /** Parameter name, used as the key in the result vector. */
  name: string;
  /** Lower bound (inclusive). */
  min: number;
  /** Upper bound (inclusive). */
  max: number;
  /** Optional initial guess; clamped into `[min, max]`. Defaults to the midpoint. */
  initial?: number;
}

export interface LinearConstraint {
  /** Coefficients keyed by parameter name; missing names count as 0. */
  coefficients: Record<string, number>;
  /** Upper bound: `sum(coefficients[name] * value) <= limit`. */
  limit: number;
}

export interface OptimizationProblem {
  parameters: ParameterSpec[];
  /** Objective to minimise. Must return a finite number. */
  objective: (values: Record<string, number>) => number;
  constraints?: LinearConstraint[];
}

export interface OptimizationOptions {
  /** Maximum number of coordinate-descent sweeps. Default 200. */
  maxIterations?: number;
  /** Initial step size as a fraction of each parameter's range. Default 0.25. */
  initialStepFraction?: number;
  /** Step shrink factor applied when a sweep makes no progress. Default 0.5. */
  shrinkFactor?: number;
  /** Stop when the step size falls below this fraction of the range. Default 1e-6. */
  tolerance?: number;
}

export interface OptimizationResult {
  /** Best feasible parameter values found. */
  values: Record<string, number>;
  /** Objective value at `values`. */
  score: number;
  /** Number of sweeps performed. */
  iterations: number;
  /** True when the result passed `validateOptimizationResult`. */
  valid: boolean;
}

export class OptimizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OptimizationError';
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new OptimizationError(`${label} must be a finite number`);
  }
}

/** Throws `OptimizationError` when the problem definition itself is unusable. */
export function validateProblem(problem: OptimizationProblem): void {
  if (problem.parameters.length === 0) {
    throw new OptimizationError('At least one parameter is required');
  }
  const seen = new Set<string>();
  for (const spec of problem.parameters) {
    if (seen.has(spec.name)) {
      throw new OptimizationError(`Duplicate parameter "${spec.name}"`);
    }
    seen.add(spec.name);
    assertFinite(spec.min, `Parameter "${spec.name}" min`);
    assertFinite(spec.max, `Parameter "${spec.name}" max`);
    if (spec.min > spec.max) {
      throw new OptimizationError(`Parameter "${spec.name}" has min > max`);
    }
    if (spec.initial !== undefined) {
      assertFinite(spec.initial, `Parameter "${spec.name}" initial`);
    }
  }
  for (const constraint of problem.constraints ?? []) {
    assertFinite(constraint.limit, 'Constraint limit');
    for (const [name, coefficient] of Object.entries(constraint.coefficients)) {
      assertFinite(coefficient, `Constraint coefficient for "${name}"`);
    }
  }
}

/** True when every linear constraint is satisfied by `values`. */
export function satisfiesConstraints(
  values: Record<string, number>,
  constraints: readonly LinearConstraint[] = [],
): boolean {
  for (const constraint of constraints) {
    let total = 0;
    for (const [name, coefficient] of Object.entries(constraint.coefficients)) {
      total += coefficient * (values[name] ?? 0);
    }
    if (total > constraint.limit + 1e-9) return false;
  }
  return true;
}

/** True when `values` respects every parameter's box bounds. */
export function withinBounds(
  values: Record<string, number>,
  parameters: readonly ParameterSpec[],
): boolean {
  for (const spec of parameters) {
    const value = values[spec.name];
    if (value === undefined || !Number.isFinite(value)) return false;
    if (value < spec.min - 1e-9 || value > spec.max + 1e-9) return false;
  }
  return true;
}

/**
 * Validates an optimization result against the problem it was produced for.
 * Returns a list of human-readable problems; an empty list means valid.
 */
export function validateOptimizationResult(
  result: OptimizationResult,
  problem: OptimizationProblem,
): string[] {
  const issues: string[] = [];
  if (!withinBounds(result.values, problem.parameters)) {
    issues.push('Result contains values outside parameter bounds');
  }
  if (!satisfiesConstraints(result.values, problem.constraints)) {
    issues.push('Result violates one or more linear constraints');
  }
  if (!Number.isFinite(result.score)) {
    issues.push('Result score is not finite');
  }
  return issues;
}

/**
 * Minimises `problem.objective` subject to the problem's constraints.
 *
 * Uses projected coordinate descent: each sweep tries a positive and negative
 * step for every parameter, keeps the best feasible move, and shrinks the step
 * when a sweep makes no progress. Throws `OptimizationError` when the problem is
 * invalid or no feasible point can be found.
 */
export function optimizeParameters(
  problem: OptimizationProblem,
  options: OptimizationOptions = {},
): OptimizationResult {
  validateProblem(problem);

  const maxIterations = options.maxIterations ?? 200;
  const initialStepFraction = options.initialStepFraction ?? 0.25;
  const shrinkFactor = options.shrinkFactor ?? 0.5;
  const tolerance = options.tolerance ?? 1e-6;
  const constraints = problem.constraints ?? [];

  const values: Record<string, number> = {};
  for (const spec of problem.parameters) {
    const start = spec.initial ?? (spec.min + spec.max) / 2;
    values[spec.name] = clamp(start, spec.min, spec.max);
  }

  const evaluate = (candidate: Record<string, number>): number => {
    const score = problem.objective(candidate);
    assertFinite(score, 'Objective value');
    return score;
  };

  if (!satisfiesConstraints(values, constraints)) {
    throw new OptimizationError('Initial parameter values violate constraints');
  }

  let score = evaluate(values);
  let iterations = 0;

  for (const spec of problem.parameters) {
    const range = spec.max - spec.min;
    let step = range * initialStepFraction;
    const minStep = Math.max(range * tolerance, Number.EPSILON);

    while (step > minStep && iterations < maxIterations) {
      iterations += 1;
      let improved = false;

      for (const direction of [1, -1]) {
        const candidate = clamp(values[spec.name] + direction * step, spec.min, spec.max);
        if (candidate === values[spec.name]) continue;
        const trial = { ...values, [spec.name]: candidate };
        if (!satisfiesConstraints(trial, constraints)) continue;
        const trialScore = evaluate(trial);
        if (trialScore < score) {
          values[spec.name] = candidate;
          score = trialScore;
          improved = true;
        }
      }

      if (!improved) step *= shrinkFactor;
    }
  }

  const result: OptimizationResult = { values, score, iterations, valid: false };
  const issues = validateOptimizationResult(result, problem);
  if (issues.length > 0) {
    throw new OptimizationError(`Optimization produced an invalid result: ${issues.join('; ')}`);
  }
  result.valid = true;
  return result;
}
