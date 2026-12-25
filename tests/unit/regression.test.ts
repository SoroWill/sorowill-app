import { describe, it, expect } from 'vitest';
import {
  fitLinearRegression,
  predict,
  predictBatch,
  computeAccuracyMetrics,
  evaluateModel,
  RegressionError,
  type RegressionSample,
} from '@/lib/regression';

describe('regression analysis (#1054)', () => {
  it('fits a simple linear model exactly', () => {
    const samples: RegressionSample[] = [
      { x: [1], y: 3 },
      { x: [2], y: 5 },
      { x: [3], y: 7 },
      { x: [4], y: 9 },
    ];
    const model = fitLinearRegression(samples);
    expect(model.intercept).toBeCloseTo(1, 10);
    expect(model.coefficients[0]).toBeCloseTo(2, 10);
    expect(model.sampleCount).toBe(4);
    expect(model.rSquared).toBeCloseTo(1, 10);
    expect(predict(model, [5])).toBeCloseTo(11, 10);
  });

  it('fits a multiple linear model', () => {
    const samples: RegressionSample[] = [
      { x: [1, 0], y: 4 },
      { x: [0, 1], y: 5 },
      { x: [1, 1], y: 9 },
      { x: [2, 1], y: 13 },
    ];
    const model = fitLinearRegression(samples);
    expect(model.intercept).toBeCloseTo(0, 8);
    expect(model.coefficients[0]).toBeCloseTo(4, 8);
    expect(model.coefficients[1]).toBeCloseTo(5, 8);
    expect(predictBatch(model, [[3, 2], [0, 0]])).toEqual([
      expect.closeTo(22, 8),
      expect.closeTo(0, 8),
    ]);
  });

  it('computes accuracy metrics', () => {
    const metrics = computeAccuracyMetrics([1, 2, 3], [1, 2, 4]);
    expect(metrics.count).toBe(3);
    expect(metrics.mae).toBeCloseTo(1 / 3, 10);
    expect(metrics.mse).toBeCloseTo(1 / 3, 10);
    expect(metrics.rmse).toBeCloseTo(Math.sqrt(1 / 3), 10);
    expect(metrics.rSquared).toBeCloseTo(0.5, 10);
  });

  it('evaluates a model on held-out samples', () => {
    const model = fitLinearRegression([
      { x: [0], y: 1 },
      { x: [1], y: 3 },
      { x: [2], y: 5 },
    ]);
    const metrics = evaluateModel(model, [{ x: [3], y: 7 }]);
    expect(metrics.mae).toBeCloseTo(0, 10);
    expect(metrics.rSquared).toBe(1);
  });

  it('rejects invalid input', () => {
    expect(() => fitLinearRegression([])).toThrow(RegressionError);
    expect(() => fitLinearRegression([{ x: [], y: 1 }])).toThrow(RegressionError);
    expect(() =>
      fitLinearRegression([
        { x: [1], y: 1 },
        { x: [1, 2], y: 2 },
      ]),
    ).toThrow(RegressionError);
    expect(() =>
      fitLinearRegression([
        { x: [1], y: 1 },
        { x: [1], y: 2 },
      ]),
    ).toThrow(RegressionError);
    const model = fitLinearRegression([
      { x: [1], y: 1 },
      { x: [2], y: 3 },
    ]);
    expect(() => predict(model, [1, 2])).toThrow(RegressionError);
    expect(() => computeAccuracyMetrics([1], [1, 2])).toThrow(RegressionError);
  });
});
