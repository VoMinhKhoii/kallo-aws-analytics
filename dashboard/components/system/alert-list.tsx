'use client';
import { useResource } from '@/lib/traces-ui/use-resource';
import { MetricSection } from '@/components/shared/metric-section';
import { date } from '@/components/admin/premium/shared';
import type { AlertStatus } from '@/lib/admin/alert-status';

/** Every Google Cloud alert that emails the owner, firing ones first. */
export function AlertList() {
  const { data, error, loading, refresh } = useResource<{ alerts: AlertStatus[] }>('/api/alerts');
  if (loading && !data) return <MetricSection title="Alerts"><p className="text-sm text-muted-foreground">Checking alerts…</p></MetricSection>;
  return <MetricSection title="Alerts" error={data ? null : error} retry={refresh} empty={data?.alerts.length === 0} emptyLabel="No alerts are set up.">
    <ul className="grid text-sm">{data?.alerts.map(a => <li key={a.name} className="flex items-baseline justify-between gap-4 border-t border-border py-3 first:border-t-0 first:pt-0">
      <span className="min-w-0">{a.name}</span>
      <span className={`shrink-0 ${a.firingSince ? 'mark-bad' : 'mark-good text-muted-foreground'}`}>{a.firingSince ? `Firing since ${date(a.firingSince)}` : 'OK'}</span>
    </li>)}</ul>
  </MetricSection>;
}
