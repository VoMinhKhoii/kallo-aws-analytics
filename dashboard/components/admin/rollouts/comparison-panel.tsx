'use client';

import { useState } from 'react';
import { decimal, int, ms, usd } from '@/lib/ai-usage/format';
import type { PipelineComparison } from '@/lib/admin/rollouts/shared';
import { MetricSection } from '@/components/shared/metric-section';

function fmtPct(v: number | null): string {
  if (v == null || Number.isNaN(v)) return '—';
  return `${decimal(v, 1)}%`;
}

function fmtDelta(
  cur: number | null,
  base: number | null,
  opts: { lowerIsBetter?: boolean; mode: 'pct' | 'pt' }
): { text: string; tone: 'good' | 'bad' | 'neutral' } | null {
  if (cur == null || base == null) return null;
  if (opts.mode === 'pt') {
    const diff = cur - base;
    if (Math.abs(diff) < 0.05) return { text: '0.0 pt', tone: 'neutral' };
    const good = opts.lowerIsBetter ? diff < 0 : diff > 0;
    return {
      text: `${diff >= 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)} pt`,
      tone: good ? 'good' : 'bad',
    };
  }
  if (base === 0) return null;
  const rel = ((cur - base) / base) * 100;
  if (Math.abs(rel) < 0.5) return { text: '0%', tone: 'neutral' };
  const good = opts.lowerIsBetter ? rel < 0 : rel > 0;
  return {
    text: `${rel >= 0 ? '+' : '−'}${Math.abs(rel).toFixed(1)}%`,
    tone: good ? 'good' : 'bad',
  };
}

interface RowDef {
  label: string;
  singleText: string;
  v2Text: string;
  diff: { text: string; tone: 'good' | 'bad' | 'neutral' } | null;
}

export function ComparisonPanel({ comparison }: { comparison: PipelineComparison }) {
  const [expanded, setExpanded] = useState(false);
  const { single, v2 } = comparison;
  const totalRuns = single.runs + v2.runs;
  const singleShare = totalRuns > 0 ? (single.runs / totalRuns) * 100 : null;
  const v2Share = totalRuns > 0 ? (v2.runs / totalRuns) * 100 : null;

  const primary: RowDef[] = [
    {
      label: 'Runs',
      singleText:
        !expanded || singleShare == null ? int(single.runs) : `${int(single.runs)} (${decimal(singleShare, 1)}%)`,
      v2Text: !expanded || v2Share == null ? int(v2.runs) : `${int(v2.runs)} (${decimal(v2Share, 1)}%)`,
      diff: null,
    },
    {
      label: 'Cost / 1k runs',
      singleText: usd(single.avgCostPer1kUsd),
      v2Text: usd(v2.avgCostPer1kUsd),
      diff: fmtDelta(single.avgCostPer1kUsd, v2.avgCostPer1kUsd, {
        lowerIsBetter: true,
        mode: 'pct',
      }),
    },
    {
      label: 'p50 latency',
      singleText: ms(single.p50Ms),
      v2Text: ms(v2.p50Ms),
      diff: fmtDelta(single.p50Ms, v2.p50Ms, { lowerIsBetter: true, mode: 'pct' }),
    },
    {
      label: 'p95 latency',
      singleText: ms(single.p95Ms),
      v2Text: ms(v2.p95Ms),
      diff: fmtDelta(single.p95Ms, v2.p95Ms, { lowerIsBetter: true, mode: 'pct' }),
    },
    {
      label: 'DB match rate',
      singleText: fmtPct(single.matchedRatePct),
      v2Text: fmtPct(v2.matchedRatePct),
      diff: fmtDelta(single.matchedRatePct, v2.matchedRatePct, {
        lowerIsBetter: false,
        mode: 'pt',
      }),
    },
  ];
  const details: RowDef[] = [
    {
      label: 'Unique users',
      singleText: int(single.uniqueUsers),
      v2Text: int(v2.uniqueUsers),
      diff: null,
    },
    {
      label: 'Runs ≥ 10 s',
      singleText: fmtPct(single.over10sPct),
      v2Text: fmtPct(v2.over10sPct),
      diff: fmtDelta(single.over10sPct, v2.over10sPct, { lowerIsBetter: true, mode: 'pt' }),
    },
    {
      label: 'Retry rate',
      singleText: fmtPct(single.retryRatePct),
      v2Text: fmtPct(v2.retryRatePct),
      diff: fmtDelta(single.retryRatePct, v2.retryRatePct, { lowerIsBetter: true, mode: 'pt' }),
    },
  ];
  const rows = expanded ? [...primary, ...details] : primary;

  return (
    <MetricSection
      title="Performance"
      empty={totalRuns === 0}
      emptyLabel="No production pipeline runs recorded in this window yet."
      action={
        <span className="text-right text-xs text-[var(--console-faint)]">
          Production only · no replays
        </span>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px] sm:text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="py-2 pr-4 font-normal">Metric</th>
              <th className="py-2 px-2 text-right font-medium text-foreground">v3</th>
              <th className="py-2 px-2 text-right font-medium text-foreground">v2</th>
              <th className="py-2 pl-2 text-right font-normal">v3 vs v2</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.label} className="transition-colors hover:bg-secondary/60">
                <td className="py-2.5 pr-1 text-muted-foreground">{row.label}</td>
                <td className="tabular py-2.5 px-2 text-right font-medium text-foreground">
                  {row.singleText}
                </td>
                <td className="tabular py-2.5 px-2 text-right text-foreground">{row.v2Text}</td>
                <td className="tabular whitespace-nowrap py-2.5 pl-2 text-right text-xs">
                  {row.diff ? (
                    <span
                      className={
                        row.diff.tone === 'good'
                          ? 'mark-good font-medium'
                          : row.diff.tone === 'bad'
                            ? 'mark-bad font-medium'
                            : 'text-muted-foreground'
                      }
                    >
                      {row.diff.text}
                    </span>
                  ) : (
                    <span className="text-[var(--console-quiet)]">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        className="mt-2 self-start py-2 text-xs font-medium text-[var(--console-accent)] hover:underline"
        onClick={() => setExpanded((prev) => !prev)}
      >
        {expanded ? 'Show fewer metrics' : 'Show all metrics'}
      </button>
    </MetricSection>
  );
}
