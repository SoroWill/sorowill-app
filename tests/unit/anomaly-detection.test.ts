import { describe, expect, it } from 'vitest';

import {
  AnomalyModel,
  DEFAULT_ANOMALY_RULES,
  recordRequestOutcome,
  type AnomalyAlert,
} from '@/lib/anomalyDetection';

const MINUTE = 60_000;

describe('AnomalyModel (#1057)', () => {
  it('records samples and keeps recent/baseline windows separate', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    model.record('latency_ms', 100, 0);
    model.record('latency_ms', 120, 2 * MINUTE);

    expect(model.recent('latency_ms', 2 * MINUTE + 1).map((s) => s.value)).toEqual([120]);
    expect(model.baseline('latency_ms', 2 * MINUTE + 1).map((s) => s.value)).toEqual([100]);
  });

  it('fires a latency_spike alert when the recent window exceeds the baseline', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    for (let i = 0; i < 5; i += 1) model.record('latency_ms', 100, i * 1000);
    for (let i = 0; i < 5; i += 1) model.record('latency_ms', 900, 2 * MINUTE + i * 1000);

    const alerts = model.evaluate(2 * MINUTE + 10_000);
    expect(alerts.map((a) => a.kind)).toEqual(['latency_spike']);
    expect(alerts[0].severity).toBe('medium');
    expect(alerts[0].value).toBe(900);
    expect(alerts[0].baseline).toBe(100);
  });

  it('fires an error_rate_spike alert for a burst of 5xx responses', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    for (let i = 0; i < 5; i += 1) model.record('error_rate', 0, i * 1000);
    for (let i = 0; i < 5; i += 1) model.record('error_rate', 1, 2 * MINUTE + i * 1000);

    const alerts = model.evaluate(2 * MINUTE + 10_000);
    expect(alerts.map((a) => a.kind)).toContain('error_rate_spike');
  });

  it('does not fire when the recent window is below the absolute floor', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    for (let i = 0; i < 5; i += 1) model.record('latency_ms', 10, i * 1000);
    for (let i = 0; i < 5; i += 1) model.record('latency_ms', 50, 2 * MINUTE + i * 1000);

    expect(model.evaluate(2 * MINUTE + 10_000)).toEqual([]);
  });

  it('requires the rule minimum sample count before firing', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    model.record('latency_ms', 5000, 2 * MINUTE);
    expect(model.evaluate(2 * MINUTE + 1000)).toEqual([]);
  });

  it('delivers alerts to subscribed sinks and supports unsubscribe', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    const received: AnomalyAlert[] = [];
    const unsubscribe = model.subscribe((alert) => received.push(alert));

    for (let i = 0; i < 5; i += 1) model.record('latency_ms', 100, i * 1000);
    for (let i = 0; i < 5; i += 1) model.record('latency_ms', 900, 2 * MINUTE + i * 1000);
    model.evaluate(2 * MINUTE + 10_000);
    expect(received).toHaveLength(1);

    unsubscribe();
    model.evaluate(2 * MINUTE + 10_000);
    expect(received).toHaveLength(1);
  });

  it('records request outcomes and evaluates in one call', () => {
    const model = new AnomalyModel({ windowMs: MINUTE, baselineMs: 5 * MINUTE });
    for (let i = 0; i < 5; i += 1) {
      recordRequestOutcome(model, { durationMs: 100, status: 200 }, i * 1000);
    }
    let alerts: AnomalyAlert[] = [];
    for (let i = 0; i < 5; i += 1) {
      alerts = recordRequestOutcome(model, { durationMs: 900, status: 500 }, 2 * MINUTE + i * 1000);
    }
    expect(alerts.map((a) => a.kind)).toEqual(
      expect.arrayContaining(['latency_spike', 'error_rate_spike', 'error_volume_spike']),
    );
  });

  it('exposes the default rule set and resets state', () => {
    expect(DEFAULT_ANOMALY_RULES.length).toBeGreaterThan(0);
    const model = new AnomalyModel();
    model.record('latency_ms', 100, 0);
    model.reset();
    expect(model.recent('latency_ms', 1)).toEqual([]);
  });
});
