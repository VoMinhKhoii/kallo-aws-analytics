'use client';
import dynamic from 'next/dynamic';
import { Change } from '@/components/shared/kpi-cell';
import { ChartSkeleton } from '@/components/shared/chart-skeleton';
import { MetricSection } from '@/components/shared/metric-section';
import { MetricTabs, type MetricTab } from '@/components/shared/metric-tabs';
import { AiFrame } from '@/components/ai-usage/ai-frame';
import { PageSkeleton } from '@/components/shared/page-skeleton';
import { delta, int, ms, pct, usd } from '@/lib/ai-usage/format';
import { useResource } from '@/lib/traces-ui/use-resource';
import type { SafetyReport, SafetySummary } from '@/lib/safety-check/types';
import { useUrlState } from '@/lib/use-url-state';
import type { Window } from '@/lib/windows';
import type { SafetyMetric } from './safety-chart';
import { SafetyTexts } from './safety-texts';

const CHART_HEIGHT = 300;
const SafetyChart = dynamic(() => import('./safety-chart').then((m) => m.SafetyChart), { ssr: false, loading: () => <ChartSkeleton height={CHART_HEIGHT} /> });
const METRICS = ['refusedRate', 'p95', 'backupRate', 'costPer1k'] as const satisfies readonly (keyof SafetySummary)[];
const LABELS: Record<SafetyMetric, { label: string; format: (v: number | null) => string; points: boolean }> = {
  refusedRate: { label: 'Refused', format: (v) => pct(v), points: true },
  p95: { label: 'p95 latency', format: ms, points: false },
  backupRate: { label: 'Backup used', format: (v) => pct(v), points: true },
  costPer1k: { label: 'Cost / 1k meals', format: usd, points: false },
};

export function SafetyCheck({ window, setWindow }: { window: Window; setWindow: (window: string) => void }) {
  const [metric, setMetric] = useUrlState<SafetyMetric>('metric', 'refusedRate', METRICS);
  const report = useResource<SafetyReport>(`/api/safety-check?w=${window}`);
  const data = report.data;
  const tabs: MetricTab[] = data ? METRICS.map((key) => {
    const { label, format, points } = LABELS[key];
    // More refusals can mean more attacks, not a worse check, so that tab shows its count instead of a red or green change.
    const change = key === 'refusedRate'
      ? <span className="text-xs text-[var(--console-faint)]">{int(data.current.refused)} of {int(data.current.checks)} meals</span>
      : <Change change={delta(data.current[key], data.previous[key], points)} goodUp={false} vs={`vs prior ${window}`} />;
    return { key, label, value: format(data.current[key]), change };
  }) : [];
  return (
    <AiFrame window={window} onWindow={setWindow} refreshing={report.loading} onRefresh={report.refresh}>
      <div className="flex flex-col gap-8">
        {!data && report.loading && <PageSkeleton title="Safety check" header={false} charts={1} cells={4} rows />}
        {report.error && <MetricSection title="Results" error={report.error} retry={report.refresh} />}
        {data && data.current.checks === 0 && <p className="text-sm text-muted-foreground">No meals were checked in this window.</p>}
        {data && data.current.checks > 0 && <>
          <MetricTabs tabs={tabs} value={metric} onChange={setMetric}>
            <SafetyChart rows={data.series} metric={metric} hourly={window === '24h'} height={CHART_HEIGHT} />
          </MetricTabs>
          <SafetyTexts refused={data.refused} letIn={data.letIn} window={window} />
        </>}
      </div>
    </AiFrame>
  );
}
