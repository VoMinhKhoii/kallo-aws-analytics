'use client';
import { TrendChart } from '@/components/ai-usage/trend-chart';
import { int, ms, msAxis, pct, usd } from '@/lib/ai-usage/format';
import type { ModelMeta } from '@/lib/ai-usage/models';
import type { SafetyBucket, SafetySummary } from '@/lib/safety-check/types';

export type SafetyMetric = Exclude<keyof SafetySummary, 'checks' | 'refused'>;
const series = (key: string, label: string, color: string): ModelMeta => ({ key, id: key, label, color, vendor: 'Other', role: '' });

const REASONS = [series('attack', 'Attack', 'var(--console-brick)'), series('no_food', 'Not food', 'var(--console-data)'), series('unchecked', 'Could not check', 'var(--console-amber)')];
// The System page's colours for the same three percentiles. Its p50 and p95 greys sit close together, so p50 is dashed.
const LATENCY = [series('p50', 'p50', 'var(--console-faint)'), series('p95', 'p95', 'var(--console-data)'), series('p99', 'p99', 'var(--console-data-2)')];
const P50 = new Set(['p50']);

/** One line chart per tab. A refusal reason that never came up in the window draws no line, and days before the first check are left out. */
export function SafetyChart({ rows, metric, hourly, height }: { rows: SafetyBucket[]; metric: SafetyMetric; hourly: boolean; height: number }) {
  const shared = { bare: true, compact: true, seriesOnly: true, title: metric, rows, hourly, height };
  switch (metric) {
    case 'refusedRate': return <TrendChart {...shared} integer rows={rows.slice(rows.findIndex((r) => r.checks > 0))} format={int} axis={int} emptyMessage="No meals were refused in this window."
      models={REASONS.filter((r) => rows.some((row) => Number(row[r.key]) > 0))} />;
    case 'p95': return <TrendChart {...shared} durationAxis format={ms} axis={msAxis} models={LATENCY} dashed={P50} />;
    case 'backupRate': return <TrendChart {...shared} percent format={(v) => pct(v)} axis={(v) => pct(v, 0)} models={[series('backupRate', 'Backup used', 'var(--console-data)')]} />;
    case 'costPer1k': return <TrendChart {...shared} format={usd} axis={usd} models={[series('costPer1k', 'Cost / 1k meals', 'var(--console-data)')]} />;
  }
}
