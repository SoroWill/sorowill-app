/**
 * App anomaly detection (#1057).
 *
 * A small, dependency-free anomaly model over the in-process metrics store
 * (`src/lib/metrics.ts`). Samples are kept in bounded ring buffers; detection
 * rules compare the most recent window against a rolling baseline and emit
 * alerts through a pluggable alert sink.
 *
 * The model is intentionally simple and deterministic so it can be unit
 * tested without a clock or network: every entry point takes an explicit
 * `now` timestamp.
 */

export type AnomalyKind =
  | 'error_rate_spike'
  | 'latency_spike'
  | 'event_burst'
  | 'error_volume_spike';

export type AnomalySeverity = 'low' | 'medium' | 'high';

export interface AnomalySample {
  /** Metric name, e.g. "error_rate", "latency_ms", "event:wallet_connect". */
  metric: string;
  value: number;
  at: number;
}

export interface AnomalyAlert {
  kind: AnomalyKind;
  severity: AnomalySeverity;
  metric: string;
  value: number;
  baseline: number;
  threshold: number;
  message: string;
  at: number;
}

export interface AnomalyRule {
  kind: AnomalyKind;
  metric: string;
  /** Minimum number of samples in the recent window before the rule fires. */
  minSamples: number;
  /** Multiplier over the baseline mean that counts as anomalous. */
  multiplier: number;
  /** Absolute floor so tiny baselines do not trigger on noise. */
  minValue: number;
  severity: AnomalySeverity;
  /** How to collapse a window of samples into one number. Defaults to 'mean'. */
  aggregate?: 'mean' | 'sum';
}

export interface AnomalyModelOptions {
  /** Length of the recent window in milliseconds. */
  windowMs?: number;
  /** Length of the baseline window in milliseconds (before the recent window). */
  baselineMs?: number;
  /** Maximum samples retained per metric. */
  maxSamplesPerMetric?: number;
  rules?: readonly AnomalyRule[];
}

export const DEFAULT_ANOMALY_RULES: readonly AnomalyRule[] = [
  {
    kind: 'error_rate_spike',
    metric: 'error_rate',
    minSamples: 5,
    multiplier: 2,
    minValue: 0.05,
    severity: 'high',
  },
  {
    kind: 'latency_spike',
    metric: 'latency_ms',
    minSamples: 5,
    multiplier: 2,
    minValue: 500,
    severity: 'medium',
  },
  {
    kind: 'error_volume_spike',
    metric: 'error_count',
    minSamples: 3,
    multiplier: 3,
    minValue: 5,
    severity: 'high',
    aggregate: 'sum',
  },
  {
    kind: 'event_burst',
    metric: 'event_count',
    minSamples: 3,
    multiplier: 4,
    minValue: 20,
    severity: 'low',
    aggregate: 'sum',
  },
];

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_BASELINE_MS = 5 * 60_000;
const DEFAULT_MAX_SAMPLES = 500;

export type AlertSink = (alert: AnomalyAlert) => void;

/** In-memory anomaly model: records samples and evaluates detection rules. */
export class AnomalyModel {
  private readonly samples = new Map<string, AnomalySample[]>();
  private readonly windowMs: number;
  private readonly baselineMs: number;
  private readonly maxSamplesPerMetric: number;
  private readonly rules: readonly AnomalyRule[];
  private readonly sinks: AlertSink[] = [];

  constructor(options: AnomalyModelOptions = {}) {
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.baselineMs = options.baselineMs ?? DEFAULT_BASELINE_MS;
    this.maxSamplesPerMetric = options.maxSamplesPerMetric ?? DEFAULT_MAX_SAMPLES;
    this.rules = options.rules ?? DEFAULT_ANOMALY_RULES;
  }

  /** Registers an alert sink. Returns an unsubscribe function. */
  subscribe(sink: AlertSink): () => void {
    this.sinks.push(sink);
    return () => {
      const index = this.sinks.indexOf(sink);
      if (index >= 0) this.sinks.splice(index, 1);
    };
  }

  /** Records one sample, keeping the per-metric buffer bounded. */
  record(metric: string, value: number, at: number = Date.now()): void {
    if (!Number.isFinite(value)) return;
    const list = this.samples.get(metric) ?? [];
    list.push({ metric, value, at });
    if (list.length > this.maxSamplesPerMetric) {
      list.splice(0, list.length - this.maxSamplesPerMetric);
    }
    this.samples.set(metric, list);
  }

  /** Returns the samples for a metric inside the recent window. */
  recent(metric: string, now: number = Date.now()): AnomalySample[] {
    const list = this.samples.get(metric) ?? [];
    const from = now - this.windowMs;
    return list.filter((s) => s.at > from && s.at <= now);
  }

  /** Returns the samples for a metric inside the baseline window. */
  baseline(metric: string, now: number = Date.now()): AnomalySample[] {
    const list = this.samples.get(metric) ?? [];
    const from = now - this.windowMs - this.baselineMs;
    const to = now - this.windowMs;
    return list.filter((s) => s.at > from && s.at <= to);
  }

  /** Mean of a sample list, or 0 when empty. */
  private static mean(samples: readonly AnomalySample[]): number {
    if (samples.length === 0) return 0;
    return samples.reduce((sum, s) => sum + s.value, 0) / samples.length;
  }

  /** Sum of a sample list. */
  private static sum(samples: readonly AnomalySample[]): number {
    return samples.reduce((sum, s) => sum + s.value, 0);
  }

  /** Collapses a window of samples per the rule's aggregate (defaults to mean). */
  private static aggregate(samples: readonly AnomalySample[], aggregate: AnomalyRule['aggregate']): number {
    return aggregate === 'sum' ? AnomalyModel.sum(samples) : AnomalyModel.mean(samples);
  }

  /**
   * Evaluates every rule against the recorded samples and returns the alerts
   * that fired. Alerts are also pushed to every subscribed sink.
   */
  evaluate(now: number = Date.now()): AnomalyAlert[] {
    const alerts: AnomalyAlert[] = [];

    for (const rule of this.rules) {
      const recent = this.recent(rule.metric, now);
      if (recent.length < rule.minSamples) continue;

      const recentMean = AnomalyModel.aggregate(recent, rule.aggregate);
      const baselineMean = AnomalyModel.aggregate(this.baseline(rule.metric, now), rule.aggregate);
      const threshold = Math.max(rule.minValue, baselineMean * rule.multiplier);

      if (recentMean < threshold) continue;

      const alert: AnomalyAlert = {
        kind: rule.kind,
        severity: rule.severity,
        metric: rule.metric,
        value: Math.round(recentMean * 1000) / 1000,
        baseline: Math.round(baselineMean * 1000) / 1000,
        threshold: Math.round(threshold * 1000) / 1000,
        message: `${rule.metric} ${rule.aggregate === 'sum' ? 'summed' : 'averaged'} ${recentMean.toFixed(2)} over the last ${recent.length} samples (baseline ${baselineMean.toFixed(2)}, threshold ${threshold.toFixed(2)})`,
        at: now,
      };
      alerts.push(alert);
      for (const sink of this.sinks) sink(alert);
    }

    return alerts;
  }

  /** Clears all recorded samples. */
  reset(): void {
    this.samples.clear();
  }
}

/** Convenience helper: record a request outcome and evaluate the model. */
export function recordRequestOutcome(
  model: AnomalyModel,
  outcome: { durationMs: number; status: number },
  now: number = Date.now(),
): AnomalyAlert[] {
  model.record('latency_ms', outcome.durationMs, now);
  model.record('error_rate', outcome.status >= 500 ? 1 : 0, now);
  if (outcome.status >= 500) model.record('error_count', 1, now);
  return model.evaluate(now);
}
