import 'server-only';
import { sql } from 'drizzle-orm';
import type { AppDb } from '@/lib/admin/db/client';
import type {
  PipelineComparison,
  PipelineVariantStats,
  RolloutWindow,
} from './shared';

const WINDOW_HOURS: Record<RolloutWindow, number> = {
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30,
};

function emptyVariant(version: 'single' | 'v2'): PipelineVariantStats {
  return {
    version,
    label: version === 'single' ? 'Meal Pipeline v3 (Opus + Haiku)' : 'Current (v2 Grounded)',
    runs: 0,
    uniqueUsers: 0,
    p50Ms: null,
    p95Ms: null,
    over10sPct: null,
    avgCostPer1kUsd: null,
    retryRatePct: null,
    matchedRatePct: null,
  };
}

interface ComparisonRow {
  pipeline_version: string;
  runs: number;
  unique_users: number;
  p50_ms: number | string | null;
  p95_ms: number | string | null;
  over_10s_pct: number | string | null;
  retry_rate_pct: number | string | null;
  matched_rate_pct: number | string | null;
  avg_cost_per_1k_usd: number | string | null;
}

function numOrNull(v: number | string | null | undefined): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Side-by-side production telemetry comparison between `single` (Meal Pipeline v3)
 * and `v2` (Current v2 Grounded) over the chosen lookback window, excluding replays.
 */
export async function getPipelineComparison(
  db: AppDb,
  window: RolloutWindow,
  now: Date = new Date()
): Promise<PipelineComparison> {
  const empty: PipelineComparison = {
    window,
    single: emptyVariant('single'),
    v2: emptyVariant('v2'),
  };

  const schemaRows = (await db.execute(sql`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (
        (table_name = 'pipeline_runs' AND column_name IN ('pipeline_version', 'total_ms', 'user_id_hash', 'request_id', 'retry_count', 'matched_count', 'unmatched_count'))
        OR (table_name = 'pipeline_requests' AND column_name = 'id')
        OR (table_name = 'analysis_model_budget_events' AND column_name IN ('request_id', 'cost_usd', 'request_count'))
      )
  `)) as unknown as { table_name: string; column_name: string }[];

  const has = (table: string, col: string) =>
    schemaRows.some((r) => r.table_name === table && r.column_name === col);

  if (!has('pipeline_runs', 'pipeline_version') || !has('pipeline_runs', 'total_ms')) {
    return empty;
  }

  const sinceIso = new Date(now.getTime() - WINDOW_HOURS[window] * 3_600_000).toISOString();
  const hasRequests = has('pipeline_requests', 'id') && has('pipeline_runs', 'request_id');
  const hasBudget =
    has('analysis_model_budget_events', 'request_id') &&
    has('analysis_model_budget_events', 'cost_usd') &&
    has('pipeline_runs', 'request_id');

  const replayFilter = hasRequests
    ? sql`AND NOT EXISTS (
        SELECT 1 FROM public.pipeline_requests req
        WHERE req.id::text = run.request_id
          AND to_jsonb(req)->>'replay_of_request_id' IS NOT NULL
      )`
    : sql``;

  const userExpr = has('pipeline_runs', 'user_id_hash')
    ? sql`count(DISTINCT run.user_id_hash)::int`
    : sql`0::int`;

  const retryExpr = has('pipeline_runs', 'retry_count')
    ? sql`100.0 * count(*) FILTER (WHERE run.retry_count > 0) / NULLIF(count(*), 0)`
    : sql`NULL::double precision`;

  const matchedExpr =
    has('pipeline_runs', 'matched_count') && has('pipeline_runs', 'unmatched_count')
      ? sql`100.0 * SUM(run.matched_count)::double precision / NULLIF(SUM(run.matched_count + run.unmatched_count), 0)`
      : sql`NULL::double precision`;

  const hasBudgetRequestCount = has('analysis_model_budget_events', 'request_count');
  const attemptFilter = hasBudgetRequestCount ? sql`AND request_count = 0` : sql``;

  // Match lib/traces/query.ts & lib/admin/live-metrics.ts: sum only LLM attempt rows
  // (request_count = 0) and only price a request when every attempt row has cost_usd.
  // AVG intentionally ignores NULL so unpriced runs do not drag cost toward $0.
  const costJoin = hasBudget
    ? sql`LEFT JOIN (
        SELECT request_id, SUM(cost_usd)::double precision AS total_cost_usd
        FROM public.analysis_model_budget_events
        WHERE created_at >= (${sinceIso}::timestamptz - interval '5 minutes')
          AND request_id IS NOT NULL
          ${attemptFilter}
        GROUP BY request_id
        HAVING count(*) > 0 AND count(cost_usd) = count(*)
      ) cost ON cost.request_id = run.request_id`
    : sql``;

  const costExpr = hasBudget
    ? sql`AVG(cost.total_cost_usd) * 1000.0`
    : sql`NULL::double precision`;

  const rows = (await db.execute(sql`
    SELECT
      run.pipeline_version,
      count(*)::int AS runs,
      ${userExpr} AS unique_users,
      percentile_cont(0.50) WITHIN GROUP (ORDER BY run.total_ms) FILTER (WHERE run.total_ms > 0) AS p50_ms,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY run.total_ms) FILTER (WHERE run.total_ms > 0) AS p95_ms,
      100.0 * count(*) FILTER (WHERE run.total_ms >= 10000) / NULLIF(count(*) FILTER (WHERE run.total_ms > 0), 0) AS over_10s_pct,
      ${retryExpr} AS retry_rate_pct,
      ${matchedExpr} AS matched_rate_pct,
      ${costExpr} AS avg_cost_per_1k_usd
    FROM public.pipeline_runs run
    ${costJoin}
    WHERE run.created_at >= ${sinceIso}::timestamptz
      AND run.pipeline_version IN ('single', 'v2')
      ${replayFilter}
    GROUP BY run.pipeline_version
  `)) as unknown as ComparisonRow[];

  const result: PipelineComparison = {
    window,
    single: emptyVariant('single'),
    v2: emptyVariant('v2'),
  };

  for (const row of rows) {
    if (row.pipeline_version !== 'single' && row.pipeline_version !== 'v2') continue;
    const stats: PipelineVariantStats = {
      version: row.pipeline_version,
      label:
        row.pipeline_version === 'single'
          ? 'Meal Pipeline v3 (Opus + Haiku)'
          : 'Current (v2 Grounded)',
      runs: Number(row.runs ?? 0),
      uniqueUsers: Number(row.unique_users ?? 0),
      p50Ms: numOrNull(row.p50_ms),
      p95Ms: numOrNull(row.p95_ms),
      over10sPct: numOrNull(row.over_10s_pct),
      avgCostPer1kUsd: numOrNull(row.avg_cost_per_1k_usd),
      retryRatePct: numOrNull(row.retry_rate_pct),
      matchedRatePct: numOrNull(row.matched_rate_pct),
    };
    if (row.pipeline_version === 'single') result.single = stats;
    else result.v2 = stats;
  }

  return result;
}
