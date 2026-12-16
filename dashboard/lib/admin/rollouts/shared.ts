import { z } from 'zod';

export const ROLLOUTS_MISSING = 'The feature_flags table is not in the database yet.';
export const ROLLOUT_WINDOWS = ['24h', '7d', '30d'] as const;
export type RolloutWindow = (typeof ROLLOUT_WINDOWS)[number];
export const ROLLOUT_PRESETS = [0, 10, 25, 50, 100] as const;

export const MEAL_PIPELINE = 'meal_pipeline_v3';
export const readerSchema = z.strictObject({
  model: z.enum(['opus', 'sonnet', 'haiku']),
  effort: z.enum(['low', 'medium']),
  cache: z.enum(['off', '5m', '1h']),
});
export type ReaderConfig = z.infer<typeof readerSchema>;
export const DEFAULT_READER: ReaderConfig = { model: 'opus', effort: 'low', cache: '1h' };
export const readerKeys = readerSchema.keyof().options;
export const READER_MODELS = { opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5' };

export interface FeatureFlagUser {
  userId: string;
  email: string | null;
}

export interface FeatureFlagSnapshot {
  readerConfig?: ReaderConfig;
  enabled: boolean;
  rolloutPct: number;
  allowUserIds: string[];
  denyUserIds: string[];
}

export interface FeatureFlagRecord {
  readerConfig?: ReaderConfig;
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  rolloutPct: number;
  allowUsers: FeatureFlagUser[];
  denyUsers: FeatureFlagUser[];
  updatedAt: string;
  updatedByEmail: string | null;
}

export interface FeatureFlagAuditRecord {
  id: string;
  flagKey: string;
  adminEmail: string;
  action: 'update' | 'undo';
  reason: string;
  beforeState: FeatureFlagSnapshot;
  afterState: FeatureFlagSnapshot;
  undoneAt: string | null;
  undoneByEmail: string | null;
  createdAt: string;
}

export interface PipelineVariantStats {
  version: 'single' | 'v2';
  label: string;
  runs: number;
  uniqueUsers: number;
  p50Ms: number | null;
  p95Ms: number | null;
  over10sPct: number | null;
  avgCostPer1kUsd: number | null;
  retryRatePct: number | null;
  matchedRatePct: number | null;
}

export interface PipelineComparison {
  window: RolloutWindow;
  single: PipelineVariantStats;
  v2: PipelineVariantStats;
}

export interface RolloutsPayload {
  flagsReady: boolean;
  flags: FeatureFlagRecord[];
  audit: FeatureFlagAuditRecord[];
  comparison: PipelineComparison;
  window: RolloutWindow;
}

const emailListSchema = z
  .array(z.string().trim().toLowerCase().pipe(z.email('Use a real email address.')))
  .max(50, 'At most 50 override emails per list.')
  .transform((emails) => Array.from(new Set(emails)));

export const updateRolloutInputSchema = z.object({
  kind: z.literal('update'),
  readerConfig: readerSchema.optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
  keepOverrides: z.boolean().optional(),
  key: z.string().trim().min(1, 'Flag key is required.').max(64),
  enabled: z.boolean(),
  rolloutPct: z.coerce
    .number()
    .int('Rollout must be a whole number.')
    .min(0, 'Rollout must be at least 0%.')
    .max(100, 'Rollout cannot exceed 100%.'),
  allowEmails: emailListSchema.default([]),
  denyEmails: emailListSchema.default([]),
  reason: z
    .string()
    .trim()
    .min(3, 'Say why, in a few words.')
    .max(300, 'Keep the reason under 300 characters.'),
}).refine(
  (input) => !input.readerConfig || (input.key === MEAL_PIPELINE && input.expectedUpdatedAt),
  'Reader settings require a current meal pipeline rollout. Reload and try again.'
);

export const undoRolloutInputSchema = z.object({
  kind: z.literal('undo'),
  auditId: z.string().uuid('Invalid audit record id.'),
  reason: z
    .string()
    .trim()
    .min(3, 'Say why, in a few words.')
    .max(300, 'Keep the reason under 300 characters.'),
});

export const rolloutActionSchema = z.discriminatedUnion('kind', [
  updateRolloutInputSchema,
  undoRolloutInputSchema,
]);

export type UpdateRolloutInput = z.output<typeof updateRolloutInputSchema>;
export type UndoRolloutInput = z.output<typeof undoRolloutInputSchema>;
export type RolloutActionInput = z.output<typeof rolloutActionSchema>;

export function parseRolloutWindow(raw: string | null): RolloutWindow {
  if (raw === '24h' || raw === '7d' || raw === '30d') return raw;
  return '7d';
}

export function describeFlagState(
  state: Pick<FeatureFlagSnapshot, 'enabled' | 'rolloutPct' | 'readerConfig'>
): string {
  const rollout = !state.enabled ? 'Off' : state.rolloutPct === 0
    ? 'On · 0% (overrides only)' : `On · ${state.rolloutPct}%`;
  const reader = state.readerConfig;
  if (!reader) return rollout;
  return `${rollout} · ${READER_MODELS[reader.model]} · ${reader.effort} · cache ${reader.cache}`;
}
