import { z } from 'zod';

export const ROLLOUTS_MISSING = 'The feature_flags table is not in the database yet.';
export const ROLLOUT_WINDOWS = ['24h', '7d', '30d'] as const;
export type RolloutWindow = (typeof ROLLOUT_WINDOWS)[number];
export const ROLLOUT_PRESETS = [0, 10, 25, 50, 100] as const;

export interface FeatureFlagUser {
  userId: string;
  email: string | null;
}

export interface FeatureFlagSnapshot {
  enabled: boolean;
  rolloutPct: number;
  allowUserIds: string[];
  denyUserIds: string[];
}

export interface FeatureFlagRecord {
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
});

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

export function describeFlagState(state: Pick<FeatureFlagSnapshot, 'enabled' | 'rolloutPct'>): string {
  if (!state.enabled) return 'Off';
  if (state.rolloutPct === 0) return 'On · 0% (overrides only)';
  if (state.rolloutPct === 100) return 'On · 100%';
  return `On · ${state.rolloutPct}%`;
}
