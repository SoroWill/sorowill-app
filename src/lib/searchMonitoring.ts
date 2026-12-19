export interface SearchMetricSample {
  query: string;
  durationMs: number;
  resultCount: number;
  timestampMs: number;
}

export interface SearchPerformanceAlert {
  type: "high_latency" | "zero_results_spike";
  message: string;
  value: number;
}

export class SearchPerformanceMonitor {
  private samples: SearchMetricSample[] = [];

  record(sample: SearchMetricSample): void {
    this.samples.push(sample);
  }

  getSummary() {
    if (this.samples.length === 0) {
      return { count: 0, avgDurationMs: 0, zeroResultRate: 0 };
    }
    const totalDuration = this.samples.reduce((acc, s) => acc + s.durationMs, 0);
    const zeroCount = this.samples.filter((s) => s.resultCount === 0).length;
    return {
      count: this.samples.length,
      avgDurationMs: Math.round((totalDuration / this.samples.length) * 100) / 100,
      zeroResultRate: zeroCount / this.samples.length,
    };
  }

  evaluateAlerts(latencyThresholdMs = 500, zeroRateThreshold = 0.5): SearchPerformanceAlert[] {
    const summary = this.getSummary();
    const alerts: SearchPerformanceAlert[] = [];
    if (summary.avgDurationMs > latencyThresholdMs) {
      alerts.push({
        type: "high_latency",
        message: `Average search latency ${summary.avgDurationMs}ms exceeded ${latencyThresholdMs}ms`,
        value: summary.avgDurationMs,
      });
    }
    if (summary.count > 0 && summary.zeroResultRate > zeroRateThreshold) {
      alerts.push({
        type: "zero_results_spike",
        message: `Zero-result rate ${(summary.zeroResultRate * 100).toFixed(1)}% exceeded threshold`,
        value: summary.zeroResultRate,
      });
    }
    return alerts;
  }
}
