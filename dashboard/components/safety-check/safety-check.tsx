'use client';
import { LazySeriesChart } from '@/components/charts/lazy-series-chart';
import type { Series } from '@/components/charts/series-chart';
import { Change } from '@/components/shared/kpi-cell';
import { MetricSection } from '@/components/shared/metric-section';
import { MetricTabs, type MetricTab } from '@/components/shared/metric-tabs';
import { AiFrame } from '@/components/ai-usage/ai-frame';
import { PageSkeleton } from '@/components/shared/page-skeleton';
import { delta, int, ms, pct, usd } from '@/lib/ai-usage/format';
import { useResource } from '@/lib/traces-ui/use-resource';
import type { SafetyBucket, SafetyReport, SafetyStats } from '@/lib/safety-check/types';
import { useUrlState } from '@/lib/use-url-state';
import type { Window } from '@/lib/windows';
import { SafetyTexts } from './safety-texts';

const line = (key: keyof SafetyStats, label: string, color = 'var(--console-data)'): Series => ({ key, label, color });
const REASONS = [line('attack', 'Attack', 'var(--console-brick)'), line('no_food', 'Not food'), line('unchecked', 'Could not check', 'var(--console-amber)')];
// The System page's colours for the same three percentiles. Its p50 and p95 greys sit close together, so p50 is dashed.
const LATENCY = [line('p50', 'p50', 'var(--console-faint)'), line('p95', 'p95'), line('p99', 'p99', 'var(--console-data-2)')];
const P50 = new Set(['p50']);
const METRICS = ['refusedRate', 'p95', 'backupRate', 'costPer1k'] as const;
type Metric = (typeof METRICS)[number];
const TABS: Record<Metric, { label: string; value: (v: number | null) => string; format?: 'percent' | 'duration' | 'usd'; series: Series[] }> = {
  refusedRate: { label: 'Refused', value: (v) => pct(v), series: REASONS },
  p95: { label: 'p95 latency', value: ms, format: 'duration', series: LATENCY },
  backupRate: { label: 'Backup used', value: (v) => pct(v), format: 'percent', series: [line('backupRate', 'Backup used')] },
  costPer1k: { label: 'Cost / 1k meals', value: usd, format: 'usd', series: [line('costPer1k', 'Cost / 1k meals')] },
};

/** Refusals count meals. Days before the first check are left out, and a reason that never came up draws no line. */
function chartOf(metric: Metric, rows: SafetyBucket[], hourly: boolean) {
  const { series, format } = TABS[metric];
  if (metric !== 'refusedRate') return { rows, series, format, dashed: P50 };
  return { rows: hourly ? rows : rows.slice(rows.findIndex((r) => r.checks > 0)), series: series.filter((s) => rows.some((r) => Number(r[s.key as keyof SafetyBucket]) > 0)), integer: true, emptyMessage: 'No meals were refused in this window.' };
}

export function SafetyCheck({ window, setWindow }: { window: Window; setWindow: (window: string) => void }) {
  const [metric, setMetric] = useUrlState<Metric>('metric', 'refusedRate', METRICS);
  const report = useResource<SafetyReport>(`/api/safety-check?w=${window}`);
  const data = report.data;
  const tabs: MetricTab[] = data ? METRICS.map((key) => {
    const { label, value, format } = TABS[key];
    // More refusals can mean more attacks, not a worse check, so that tab shows its count instead of a red or green change.
    const change = key === 'refusedRate'
      ? <span className="text-xs text-[var(--console-faint)]">{int(data.current.refused)} of {int(data.current.checks)} meals</span>
      : <Change change={delta(data.current[key], data.previous[key], format === 'percent')} goodUp={false} vs={`vs prior ${window}`} />;
    return { key, label, value: value(data.current[key]), change };
  }) : [];
  return (
    <AiFrame window={window} onWindow={setWindow} refreshing={report.loading} onRefresh={report.refresh}>
      <div className="flex flex-col gap-8">
        {!data && report.loading && <PageSkeleton title="Safety check" header={false} charts={1} cells={4} rows />}
        {report.error && <MetricSection title="Results" error={report.error} retry={report.refresh} />}
        {data && data.current.checks === 0 && <p className="text-sm text-muted-foreground">No meals were checked in this window.</p>}
        {data && data.current.checks > 0 && <>
          <MetricTabs tabs={tabs} value={metric} onChange={setMetric}>
            <div className="min-h-[343px]"><LazySeriesChart bare compact key={metric} title={TABS[metric].label} hourly={window === '24h'} height={300} {...chartOf(metric, data.series, window === '24h')} /></div>
          </MetricTabs>
          <SafetyTexts refused={data.refused} letIn={data.letIn} window={window} />
        </>}
      </div>
    </AiFrame>
  );
}
