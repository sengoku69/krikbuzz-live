import { afterEach, describe, expect, it } from 'vitest';
import {
  addGauge,
  getMetricValue,
  incCounter,
  observeSeconds,
  renderMetrics,
  resetMetricsForTests,
  setGauge,
} from '../../apps/server/src/lib/metrics.js';

afterEach(() => resetMetricsForTests());

describe('Prometheus metrics registry', () => {
  it('counts, sets and renders counters and gauges in Prometheus text format', () => {
    incCounter('krikbuzz_test_requests_total', 'Test requests', { route: '/api/x', status: '2xx' });
    incCounter(
      'krikbuzz_test_requests_total',
      'Test requests',
      { route: '/api/x', status: '2xx' },
      2,
    );
    setGauge('krikbuzz_test_up', 'Up gauge', 1);
    addGauge('krikbuzz_test_gauge', 'Delta gauge', 5);
    addGauge('krikbuzz_test_gauge', 'Delta gauge', -2);

    expect(getMetricValue('krikbuzz_test_requests_total', { route: '/api/x', status: '2xx' })).toBe(
      3,
    );
    expect(getMetricValue('krikbuzz_test_gauge')).toBe(3);

    const text = renderMetrics();
    expect(text).toContain('# TYPE krikbuzz_test_requests_total counter');
    expect(text).toContain('krikbuzz_test_requests_total{route="/api/x",status="2xx"} 3');
    expect(text).toContain('# TYPE krikbuzz_test_up gauge');
    expect(text).toContain('krikbuzz_test_up 1');
    expect(text).toContain('krikbuzz_test_gauge 3');
  });

  it('renders histograms with cumulative buckets, sum and count', () => {
    observeSeconds('krikbuzz_test_latency_seconds', 'Latency', 0.004, { route: '/a' });
    observeSeconds('krikbuzz_test_latency_seconds', 'Latency', 0.3, { route: '/a' });
    observeSeconds('krikbuzz_test_latency_seconds', 'Latency', 12, { route: '/a' });

    const text = renderMetrics();
    expect(text).toContain('# TYPE krikbuzz_test_latency_seconds histogram');
    // 0.004 ≤ 0.005 → first bucket; 0.3 ≤ 0.5; 12 only ≤ +Inf.
    expect(text).toContain('krikbuzz_test_latency_seconds_bucket{route="/a",le="0.005"} 1');
    expect(text).toContain('krikbuzz_test_latency_seconds_bucket{route="/a",le="0.5"} 2');
    expect(text).toContain('krikbuzz_test_latency_seconds_bucket{route="/a",le="+Inf"} 3');
    expect(text).toContain('krikbuzz_test_latency_seconds_count{route="/a"} 3');
    expect(text).toMatch(/krikbuzz_test_latency_seconds_sum\{route="\/a"\} 12\.304/);
  });

  it('escapes label values and rejects invalid metric names', () => {
    incCounter('krikbuzz_test_escape_total', 'Escape', { note: 'a"b\\c' });
    const text = renderMetrics();
    expect(text).toContain('note="a\\"b\\\\c"');
    expect(() => incCounter('Bad-Name', 'x')).toThrow();
  });

  it('rejects negative counter increments', () => {
    expect(() => incCounter('krikbuzz_test_neg_total', 'Neg', undefined, -1)).toThrow();
  });
});
