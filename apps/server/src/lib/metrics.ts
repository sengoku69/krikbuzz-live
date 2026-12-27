/**
 * Lightweight, dependency-free Prometheus metrics registry.
 *
 * Exposes counters, gauges and histograms in the Prometheus text exposition
 * format (0.0.4) at `GET /api/metrics`. All metrics are prefixed with
 * `krikbuzz_`. Label values must be low-cardinality (never user input, ids or
 * emails) — callers pass route patterns, outcome codes and provider names.
 */

type LabelValue = string | number | boolean;
export type MetricLabels = Record<string, LabelValue>;

const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function labelKey(labels: MetricLabels | undefined): string {
  if (!labels) return '';
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return '';
  return keys.map((k) => `${k}="${escapeLabelValue(String(labels[k]))}"`).join(',');
}

function formatLabels(key: string, extra?: string): string {
  if (!key && !extra) return '';
  if (!extra) return `{${key}}`;
  if (!key) return `{${extra}}`;
  return `{${key},${extra}}`;
}

const DEFAULT_BUCKETS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

interface CounterSeries {
  labels: string;
  value: number;
}
interface GaugeSeries {
  labels: string;
  value: number;
}
interface HistogramSeries {
  labels: string;
  /** Per-bucket counts (non-cumulative), same length as `buckets`. */
  bucketCounts: number[];
  sum: number;
  count: number;
}

interface CounterMetric {
  kind: 'counter';
  name: string;
  help: string;
  series: Map<string, CounterSeries>;
}
interface GaugeMetric {
  kind: 'gauge';
  name: string;
  help: string;
  series: Map<string, GaugeSeries>;
}
interface HistogramMetric {
  kind: 'histogram';
  name: string;
  help: string;
  buckets: number[];
  series: Map<string, HistogramSeries>;
}

type Metric = CounterMetric | GaugeMetric | HistogramMetric;

const registry = new Map<string, Metric>();

function validateName(name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`Invalid metric name: ${name}`);
  }
}

function getOrCreateCounter(name: string, help: string): CounterMetric {
  validateName(name);
  const existing = registry.get(name);
  if (existing) return existing as CounterMetric;
  const metric: CounterMetric = { kind: 'counter', name, help, series: new Map() };
  registry.set(name, metric);
  return metric;
}

function getOrCreateGauge(name: string, help: string): GaugeMetric {
  validateName(name);
  const existing = registry.get(name);
  if (existing) return existing as GaugeMetric;
  const metric: GaugeMetric = { kind: 'gauge', name, help, series: new Map() };
  registry.set(name, metric);
  return metric;
}

function getOrCreateHistogram(
  name: string,
  help: string,
  buckets: number[] = DEFAULT_BUCKETS_SECONDS,
): HistogramMetric {
  validateName(name);
  const existing = registry.get(name);
  if (existing) return existing as HistogramMetric;
  const metric: HistogramMetric = {
    kind: 'histogram',
    name,
    help,
    buckets: [...buckets].sort((a, b) => a - b),
    series: new Map(),
  };
  registry.set(name, metric);
  return metric;
}

/** Increments a counter (creates it on first use). */
export function incCounter(name: string, help: string, labels?: MetricLabels, value = 1): void {
  if (value < 0) throw new Error('Counters can only increase');
  const metric = getOrCreateCounter(name, help);
  const key = labelKey(labels);
  const series = metric.series.get(key) ?? { labels: key, value: 0 };
  series.value += value;
  metric.series.set(key, series);
}

/** Sets a gauge to an absolute value. */
export function setGauge(name: string, help: string, value: number, labels?: MetricLabels): void {
  const metric = getOrCreateGauge(name, help);
  const key = labelKey(labels);
  metric.series.set(key, { labels: key, value });
}

/** Increments (or decrements, with a negative delta) a gauge. */
export function addGauge(name: string, help: string, delta: number, labels?: MetricLabels): void {
  const metric = getOrCreateGauge(name, help);
  const key = labelKey(labels);
  const series = metric.series.get(key) ?? { labels: key, value: 0 };
  series.value += delta;
  metric.series.set(key, series);
}

/** Observes a duration in seconds in a histogram. */
export function observeSeconds(
  name: string,
  help: string,
  seconds: number,
  labels?: MetricLabels,
  buckets?: number[],
): void {
  const metric = getOrCreateHistogram(name, help, buckets);
  const key = labelKey(labels);
  let series = metric.series.get(key);
  if (!series) {
    series = { labels: key, bucketCounts: metric.buckets.map(() => 0), sum: 0, count: 0 };
    metric.series.set(key, series);
  }
  const value = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  const idx = metric.buckets.findIndex((bound) => value <= bound);
  if (idx >= 0) series.bucketCounts[idx]! += 1;
  series.sum += value;
  series.count += 1;
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

/** Renders all metrics in Prometheus text exposition format. */
export function renderMetrics(): string {
  const lines: string[] = [];
  const names = [...registry.keys()].sort();
  for (const name of names) {
    const metric = registry.get(name)!;
    lines.push(`# HELP ${metric.name} ${metric.help}`);
    lines.push(`# TYPE ${metric.name} ${metric.kind}`);
    if (metric.kind === 'counter') {
      for (const series of metric.series.values()) {
        lines.push(`${metric.name}${formatLabels(series.labels)} ${formatNumber(series.value)}`);
      }
    } else if (metric.kind === 'gauge') {
      for (const series of metric.series.values()) {
        lines.push(`${metric.name}${formatLabels(series.labels)} ${formatNumber(series.value)}`);
      }
    } else {
      for (const series of metric.series.values()) {
        let cumulative = 0;
        for (let i = 0; i < metric.buckets.length; i += 1) {
          cumulative += series.bucketCounts[i]!;
          const le = formatNumber(metric.buckets[i]!);
          lines.push(
            `${metric.name}_bucket${formatLabels(series.labels, `le="${le}"`)} ${cumulative}`,
          );
        }
        lines.push(
          `${metric.name}_bucket${formatLabels(series.labels, 'le="+Inf"')} ${series.count}`,
        );
        lines.push(`${metric.name}_sum${formatLabels(series.labels)} ${formatNumber(series.sum)}`);
        lines.push(`${metric.name}_count${formatLabels(series.labels)} ${series.count}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Test helper: clears every metric series. */
export function resetMetricsForTests(): void {
  registry.clear();
}

/** Test helper: reads a counter/gauge value (0 when absent). */
export function getMetricValue(name: string, labels?: MetricLabels): number {
  const metric = registry.get(name);
  if (!metric || metric.kind === 'histogram') return 0;
  return metric.series.get(labelKey(labels))?.value ?? 0;
}
