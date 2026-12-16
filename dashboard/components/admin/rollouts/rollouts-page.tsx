'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ROLLOUTS_MISSING,
  parseRolloutWindow,
  type RolloutsPayload,
  type RolloutWindow,
} from '@/lib/admin/rollouts/shared';
import { useSessionRole } from '@/lib/use-auth';
import { useRefocus } from '@/lib/use-refocus';
import { useUrlState } from '@/lib/use-url-state';
import { MetricSection } from '@/components/shared/metric-section';
import { PageHeader } from '@/components/shared/page-header';
import { PageSkeleton } from '@/components/shared/page-skeleton';
import { UrlTabs } from '@/components/shared/url-tabs';
import { fetchRollouts, secondary } from './api';
import { ComparisonPanel } from './comparison-panel';
import { FlagEditor } from './flag-editor';
import { RolloutActivity } from './rollout-activity';

export default function RolloutsPage() {
  const auth = useSessionRole();
  const [tab, setTab] = useUrlState('tab', 'flags', ['flags', 'activity']);
  const [rawWindow, setRawWindow] = useUrlState('window', '7d', ['24h', '7d', '30d']);
  const window: RolloutWindow = parseRolloutWindow(rawWindow);

  const [data, setData] = useState<RolloutsPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await fetchRollouts(window));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [window]);

  useEffect(() => {
    if (auth.role === 'founder') void load();
    else if (!auth.loading) setLoading(false);
  }, [auth.role, auth.loading, load]);

  useRefocus(() => {
    if (auth.role === 'founder') void load();
  });

  function onSaved() {
    setSaved(true);
    void load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rollouts"
        window={window}
        onWindow={(w) => {
          setRawWindow(w);
          setSaved(false);
        }}
        refreshing={loading}
        onRefresh={() => {
          if (auth.role === 'founder') void load();
        }}
      />

      {auth.error ? (
        <p role="alert" className="text-sm">
          Session unavailable: {auth.error}. Use Refresh to retry.
        </p>
      ) : auth.role !== 'founder' && !auth.loading ? (
        <p className="text-sm">
          Rollout controls require founder access. Sign in with your founder account.
        </p>
      ) : (
        <UrlTabs
          value={tab}
          onChange={(v) => {
            setTab(v);
            setSaved(false);
          }}
          items={[
            { value: 'flags', label: 'Rollouts' },
            { value: 'activity', label: 'Activity' },
          ]}
        >
          {saved && (
            <p role="status" className="text-sm text-foreground mark-good">
              Rollout saved and recorded in Activity. Kallo picks up changes within 30 seconds.
            </p>
          )}
          {error && (
            <div role="alert" className="border-t border-border pt-5">
              <p className="text-sm text-foreground mark-bad">{error}</p>
              <button type="button" className={secondary + ' mt-4'} onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {loading && !data && <PageSkeleton title="Rollouts" cells={4} charts={0} rows />}

          {data && tab === 'flags' && (
            <div className="grid gap-10">
              <ComparisonPanel comparison={data.comparison} />
              <div className="max-w-3xl">
                <MetricSection
                  title="Feature flags"
                  empty={data.flagsReady && data.flags.length === 0}
                  emptyLabel="No feature flags seeded yet."
                >
                  {!data.flagsReady ? (
                    <p className="text-sm text-muted-foreground">
                      {ROLLOUTS_MISSING} Rollout controls will appear here once Kallo’s
                      feature-flags migration is applied.
                    </p>
                  ) : (
                    <div className="grid gap-8">
                      {data.flags.map((flag) => (
                        <FlagEditor
                          key={JSON.stringify([
                            flag.key,
                            flag.enabled,
                            flag.rolloutPct,
                            flag.allowUsers,
                            flag.denyUsers,
                            flag.updatedAt,
                            flag.readerConfig,
                          ])}
                          flag={flag}
                          onSaved={onSaved}
                        />
                      ))}
                    </div>
                  )}
                </MetricSection>
              </div>
            </div>
          )}

          {data && tab === 'activity' && (
            <div className="max-w-3xl">
              {!data.flagsReady ? (
                <p className="text-sm text-muted-foreground">
                  {ROLLOUTS_MISSING} Activity will appear once Kallo’s feature-flags migration is
                  applied.
                </p>
              ) : (
                <RolloutActivity rows={data.audit} onSaved={onSaved} />
              )}
            </div>
          )}
        </UrlTabs>
      )}
    </div>
  );
}
