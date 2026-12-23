/**
 * Regression analysis (#1054): ordinary least squares model fitting, prediction
 * and accuracy metrics for numeric datasets.
 *
 * Supports simple (one feature) and multiple (n features) linear regression.
 * All maths is plain double precision; no external dependencies.
 */

export interface RegressionSample {
  /** Feature values for one observation. */
  x: number[];
  /** Observed target value. */
  y: number;
}

export interface RegressionModel {
  /** Intercept (bias) term. */
  intercept: number;
  /** One coefficient per feature, in the same order as the input features. */
  coefficients: number[];
  /** Number of observations used to fit the model. */
  sampleCount: number;
  /** Coefficient of determination (R²) on the training data. */
  rSquared: number;
}

export interface AccuracyMetrics {
  /** Mean absolute error. */
  mae: number;
  /** Mean squared error. */
  mse: number;
  /** Root mean squared error. */
  rmse: number;
  /** Coefficient of determination; 1 is perfect, 0 is no better than the mean. */
  rSquared: number;
  /** Number of compared observations. */
  count: number;
}

export class RegressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegressionError';
  }
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RegressionError(`${label} must be a finite number`);
  }
}

function validateSamples(samples: readonly RegressionSample[]): number {
  if (samples.length === 0) {
    throw new RegressionError('At least one sample is required');
  }
  const featureCount = samples[0].x.length;
  if (featureCount === 0) {
    throw new RegressionError('Samples must have at least one feature');
  }
  for (const sample of samples) {
    if (sample.x.length !== featureCount) {
      throw new RegressionError('All samples must have the same number of features');
    }
    sample.x.forEach((value, i) => assertFinite(value, `x[${i}]`));
    assertFinite(sample.y, 'y');
  }
  return featureCount;
}

/** Solve A·x = b with Gaussian elimination and partial pivoting. */
function solveLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivotRow][col])) pivotRow = row;
    }
    if (Math.abs(a[pivotRow][col]) < 1e-12) {
      throw new RegressionError('Design matrix is singular; features are collinear or constant');
    }
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }
    const pivot = a[col][col];
    for (let row = col + 1; row < n; row += 1) {
      const factor = a[row][col] / pivot;
      if (factor === 0) continue;
      for (let k = col; k <= n; k += 1) {
        a[row][k] -= factor * a[col][k];
      }
    }
  }

  const solution = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = a[row][n];
    for (let k = row + 1; k < n; k += 1) {
      sum -= a[row][k] * solution[k];
    }
    solution[row] = sum / a[row][row];
  }
  return solution;
}

/** Fit an ordinary least squares linear regression model. */
export function fitLinearRegression(samples: readonly RegressionSample[]): RegressionModel {
  const featureCount = validateSamples(samples);
  const n = samples.length;
  const dim = featureCount + 1;

  // Normal equations: (XᵀX) β = Xᵀy, with a leading 1 column for the intercept.
  const xtx: number[][] = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
  const xty: number[] = new Array<number>(dim).fill(0);

  for (const sample of samples) {
    const row = [1, ...sample.x];
    for (let i = 0; i < dim; i += 1) {
      xty[i] += row[i] * sample.y;
      for (let j = 0; j < dim; j += 1) {
        xtx[i][j] += row[i] * row[j];
      }
    }
  }

  const beta = solveLinearSystem(xtx, xty);
  const model: RegressionModel = {
    intercept: beta[0],
    coefficients: beta.slice(1),
    sampleCount: n,
    rSquared: 0,
  };
  model.rSquared = computeAccuracyMetrics(
    samples.map((s) => s.y),
    samples.map((s) => predict(model, s.x)),
  ).rSquared;
  return model;
}

/** Predict the target value for a single feature vector. */
export function predict(model: RegressionModel, x: readonly number[]): number {
  if (x.length !== model.coefficients.length) {
    throw new RegressionError(
      `Expected ${model.coefficients.length} features, received ${x.length}`,
    );
  }
  let value = model.intercept;
  for (let i = 0; i < x.length; i += 1) {
    assertFinite(x[i], `x[${i}]`);
    value += model.coefficients[i] * x[i];
  }
  return value;
}

/** Predict the target value for each feature vector. */
export function predictBatch(model: RegressionModel, inputs: readonly (readonly number[])[]): number[] {
  return inputs.map((x) => predict(model, x));
}

/** Compute accuracy metrics comparing observed values with predictions. */
export function computeAccuracyMetrics(
  actual: readonly number[],
  predicted: readonly number[],
): AccuracyMetrics {
  if (actual.length !== predicted.length) {
    throw new RegressionError('actual and predicted must have the same length');
  }
  if (actual.length === 0) {
    throw new RegressionError('At least one observation is required');
  }
  actual.forEach((v, i) => assertFinite(v, `actual[${i}]`));
  predicted.forEach((v, i) => assertFinite(v, `predicted[${i}]`));

  const count = actual.length;
  const mean = actual.reduce((sum, v) => sum + v, 0) / count;
  let absError = 0;
  let squaredError = 0;
  let totalVariance = 0;

  for (let i = 0; i < count; i += 1) {
    const error = actual[i] - predicted[i];
    absError += Math.abs(error);
    squaredError += error * error;
    totalVariance += (actual[i] - mean) ** 2;
  }

  return {
    mae: absError / count,
    mse: squaredError / count,
    rmse: Math.sqrt(squaredError / count),
    rSquared: totalVariance === 0 ? (squaredError === 0 ? 1 : 0) : 1 - squaredError / totalVariance,
    count,
  };
}

/** Evaluate a fitted model against held-out observations. */
export function evaluateModel(
  model: RegressionModel,
  samples: readonly RegressionSample[],
): AccuracyMetrics {
  validateSamples(samples);
  return computeAccuracyMetrics(
    samples.map((s) => s.y),
    samples.map((s) => predict(model, s.x)),
  );
}
