/**
 * App correlation analysis (#1053).
 *
 * Pure, dependency-free statistics helpers used to relate two numeric series:
 *   - Pearson product-moment correlation coefficient,
 *   - two-sided significance test (t distribution via the regularised incomplete beta),
 *   - a report object that classifies strength, direction and significance.
 */

export interface CorrelationResult {
  /** Pearson correlation coefficient in [-1, 1]. */
  r: number;
  /** Number of paired observations used. */
  n: number;
  /** Two-sided p-value for H0: rho = 0. */
  pValue: number;
  /** t statistic used for the significance test. */
  t: number;
  /** Degrees of freedom (n - 2). */
  df: number;
  /** True when pValue < alpha. */
  significant: boolean;
  /** Alpha level the significance decision was made at. */
  alpha: number;
}

export type CorrelationStrength = 'none' | 'weak' | 'moderate' | 'strong';

export interface CorrelationReport extends CorrelationResult {
  strength: CorrelationStrength;
  direction: 'positive' | 'negative' | 'none';
  /** Human readable one-line summary of the result. */
  summary: string;
}

export const DEFAULT_ALPHA = 0.05;

/** Minimum number of pairs needed for a meaningful correlation. */
export const MIN_CORRELATION_SAMPLES = 3;

function mean(values: readonly number[]): number {
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/**
 * Pearson correlation coefficient for two equal-length series.
 * Returns 0 when the series are too short or have zero variance.
 */
export function pearsonCorrelation(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  if (dx === 0 || dy === 0) return 0;
  const r = num / Math.sqrt(dx * dy);
  // Guard against floating point drift outside [-1, 1].
  return Math.max(-1, Math.min(1, r));
}

/** Continued fraction for the incomplete beta function (Lentz's method). */
function betaContinuedFraction(a: number, b: number, x: number): number {
  const MAX_ITERATIONS = 200;
  const EPSILON = 3e-12;
  const FPMIN = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAX_ITERATIONS; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < EPSILON) break;
  }
  return h;
}

function logGamma(z: number): number {
  // Lanczos approximation.
  const g = 7;
  const coefficients = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zz = z - 1;
  let x = coefficients[0];
  for (let i = 1; i < g + 2; i += 1) x += coefficients[i] / (zz + i);
  const t = zz + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Regularised incomplete beta function I_x(a, b). */
export function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (front * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** Two-sided p-value for a t statistic with `df` degrees of freedom. */
export function tDistributionTwoSidedPValue(t: number, df: number): number {
  if (df <= 0 || !Number.isFinite(t)) return 1;
  const x = df / (df + t * t);
  return regularizedIncompleteBeta(df / 2, 0.5, x);
}

/**
 * Full correlation analysis: coefficient, t statistic, two-sided p-value and
 * the significance decision at `alpha`.
 */
export function analyzeCorrelation(
  xs: readonly number[],
  ys: readonly number[],
  alpha: number = DEFAULT_ALPHA,
): CorrelationResult {
  const n = Math.min(xs.length, ys.length);
  if (xs.length !== ys.length || n < MIN_CORRELATION_SAMPLES) {
    return { r: 0, n, pValue: 1, t: 0, df: Math.max(0, n - 2), significant: false, alpha };
  }
  const r = pearsonCorrelation(xs, ys);
  const df = n - 2;
  if (Math.abs(r) >= 1) {
    return { r, n, pValue: 0, t: r > 0 ? Infinity : -Infinity, df, significant: true, alpha };
  }
  const t = r * Math.sqrt(df / (1 - r * r));
  const pValue = tDistributionTwoSidedPValue(t, df);
  return { r, n, pValue, t, df, significant: pValue < alpha, alpha };
}

export function classifyStrength(r: number): CorrelationStrength {
  const abs = Math.abs(r);
  if (abs < 0.1) return 'none';
  if (abs < 0.3) return 'weak';
  if (abs < 0.5) return 'moderate';
  return 'strong';
}

/** Build a report with strength, direction and a human readable summary. */
export function buildCorrelationReport(
  xs: readonly number[],
  ys: readonly number[],
  alpha: number = DEFAULT_ALPHA,
): CorrelationReport {
  const result = analyzeCorrelation(xs, ys, alpha);
  const strength = classifyStrength(result.r);
  const direction = result.r > 0 ? 'positive' : result.r < 0 ? 'negative' : 'none';
  const summary =
    result.n < MIN_CORRELATION_SAMPLES
      ? `Insufficient data (n=${result.n}); need at least ${MIN_CORRELATION_SAMPLES} pairs.`
      : `r=${result.r.toFixed(3)} (${strength} ${direction}), p=${result.pValue.toFixed(4)}, ` +
        `${result.significant ? 'significant' : 'not significant'} at alpha=${alpha}.`;
  return { ...result, strength, direction, summary };
}
