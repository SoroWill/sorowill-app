export interface ForecastPoint {
  /** Index of the forecast step (1-based, relative to the end of the history). */
  step: number;
  /** Point estimate for the series value at this step. */
  value: number;
  /** Lower bound of the confidence interval. */
  lower: number;
  /** Upper bound of the confidence interval. */
  upper: number;
}

export interface ForecastResult {
  /** Fitted level (intercept) of the linear trend. */
  intercept: number;
  /** Fitted slope per step of the linear trend. */
  slope: number;
  /** Residual standard deviation of the fit. */
  residualStdDev: number;
  /** Confidence level used for the intervals (0 < level < 1). */
  confidenceLevel: number;
  /** Forecast points, one per requested horizon step. */
  points: ForecastPoint[];
}

export interface ForecastOptions {
  /** Number of future steps to forecast. Defaults to 1. */
  horizon?: number;
  /** Confidence level for the intervals. Defaults to 0.95. */
  confidenceLevel?: number;
}

export interface AccuracyMetrics {
  /** Mean absolute error. */
  mae: number;
  /** Root mean squared error. */
  rmse: number;
  /** Mean absolute percentage error (0-100 scale), null when undefined. */
  mape: number | null;
  /** Number of compared observations. */
  count: number;
}

/** Two-sided z-scores for common confidence levels. */
const Z_SCORES: Record<string, number> = {
  '0.8': 1.2815515655446004,
  '0.9': 1.6448536269514722,
  '0.95': 1.959963984540054,
  '0.98': 2.3263478740408408,
  '0.99': 2.5758293035489004,
};

function zScoreFor(confidenceLevel: number): number {
  const key = String(confidenceLevel);
  const exact = Z_SCORES[key];
  if (exact !== undefined) return exact;
  // Fall back to a normal approximation via the inverse error function.
  const p = (1 + confidenceLevel) / 2;
  return Math.SQRT2 * inverseErf(2 * p - 1);
}

function inverseErf(x: number): number {
  // Winitzki approximation, accurate to ~1e-4 for |x| < 1.
  const a = 0.147;
  const ln = Math.log(1 - x * x);
  const term1 = 2 / (Math.PI * a) + ln / 2;
  const term2 = ln / a;
  return Math.sign(x) * Math.sqrt(Math.sqrt(term1 * term1 - term2) - term1);
}

/**
 * Fit a least-squares linear trend to `history` and project it forward.
 * Confidence intervals widen with the forecast horizon.
 */
export function forecastSeries(
  history: readonly number[],
  options: ForecastOptions = {},
): ForecastResult {
  const horizon = Math.max(1, Math.floor(options.horizon ?? 1));
  const confidenceLevel = options.confidenceLevel ?? 0.95;
  if (!(confidenceLevel > 0 && confidenceLevel < 1)) {
    throw new RangeError('confidenceLevel must be between 0 and 1');
  }
  if (history.length < 2) {
    throw new RangeError('forecastSeries requires at least 2 observations');
  }

  const n = history.length;
  const meanX = (n - 1) / 2;
  const meanY = history.reduce((sum, v) => sum + v, 0) / n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - meanX;
    sxx += dx * dx;
    sxy += dx * (history[i] - meanY);
  }

  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = meanY - slope * meanX;

  let sse = 0;
  for (let i = 0; i < n; i += 1) {
    const fitted = intercept + slope * i;
    const residual = history[i] - fitted;
    sse += residual * residual;
  }
  const dof = Math.max(1, n - 2);
  const residualStdDev = Math.sqrt(sse / dof);
  const z = zScoreFor(confidenceLevel);

  const points: ForecastPoint[] = [];
  for (let step = 1; step <= horizon; step += 1) {
    const x = n - 1 + step;
    const value = intercept + slope * x;
    const dx = x - meanX;
    const margin = z * residualStdDev * Math.sqrt(1 + 1 / n + (dx * dx) / (sxx || 1));
    points.push({ step, value, lower: value - margin, upper: value + margin });
  }

  return { intercept, slope, residualStdDev, confidenceLevel, points };
}

/** Compute accuracy metrics comparing predictions against actual values. */
export function computeAccuracyMetrics(
  actual: readonly number[],
  predicted: readonly number[],
): AccuracyMetrics {
  const count = Math.min(actual.length, predicted.length);
  if (count === 0) {
    return { mae: 0, rmse: 0, mape: null, count: 0 };
  }

  let absSum = 0;
  let sqSum = 0;
  let pctSum = 0;
  let pctCount = 0;
  for (let i = 0; i < count; i += 1) {
    const error = actual[i] - predicted[i];
    absSum += Math.abs(error);
    sqSum += error * error;
    if (actual[i] !== 0) {
      pctSum += Math.abs(error / actual[i]);
      pctCount += 1;
    }
  }

  return {
    mae: absSum / count,
    rmse: Math.sqrt(sqSum / count),
    mape: pctCount === 0 ? null : (pctSum / pctCount) * 100,
    count,
  };
}
