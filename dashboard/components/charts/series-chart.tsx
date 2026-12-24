"use client";
import { TrendChart } from '@/components/ai-usage/trend-chart';
import { compact, decimal, int, ms, pct, usd } from '@/lib/ai-usage/format';
import type { ModelMeta } from '@/lib/ai-usage/models';
export type Series = { key: string; label: string; color: string };
export function SeriesChart({ tooltipNote, title, subtitle, rows, series, format = 'number', bars = false, hourly = false, stacked = false, step = false, integer = false, partialLast = hourly, windowLabel, seriesSubs, compact: inlineLegend, bare, height, dashed, emptyMessage }: {
  tooltipNote?: (row: Record<string, unknown>) => string | null;
  title: string;
  subtitle?: string;
  rows: ({date: string} & Record<string, unknown>)[];
  series: Series[];
  format?: 'number' | 'percent' | 'duration' | 'usd';
  bars?: boolean;
  hourly?: boolean;
  partialLast?: boolean; stacked?: boolean; step?: boolean; integer?: boolean; windowLabel?: string; seriesSubs?: Record<string,string>; compact?: boolean; bare?: boolean; height?: number; dashed?: ReadonlySet<string>; emptyMessage?: string;
}) {
  const fmt = format === 'percent' ? pct : format === 'duration' ? ms : format === 'usd' ? usd : integer || bars ? int : decimal;
  const axis = format === 'percent' ? (v:number)=>pct(v,0) : format === 'duration' ? (v:number)=>`${Math.round(v/1000)} s` : format === 'usd' ? usd : compact;
  const models: ModelMeta[] = series.map(s => ({...s, id: s.key, vendor: 'Other', role: ''}));
  return <TrendChart tooltipNote={tooltipNote} title={title} subtitle={subtitle} rows={rows} models={models} format={fmt} axis={axis} seriesOnly bars={bars} hourly={hourly} partialLast={partialLast} stacked={stacked} step={step} integer={integer} totals={bars} windowLabel={windowLabel} durationAxis={format==='duration'} percent={format==='percent'} seriesSubs={seriesSubs} compact={inlineLegend} bare={bare} height={height} dashed={dashed} emptyMessage={emptyMessage} />;
}
