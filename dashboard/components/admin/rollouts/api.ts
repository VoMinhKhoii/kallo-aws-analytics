import { apiFetch } from '@/lib/api-fetch';
import type {
  FeatureFlagRecord,
  RolloutActionInput,
  RolloutsPayload,
  RolloutWindow,
} from '@/lib/admin/rollouts/shared';

export const field =
  'h-9 min-w-0 w-full rounded-[5px] border border-input bg-transparent px-3 text-sm outline-none focus:border-[var(--console-accent)]';
export const button =
  'inline-flex h-9 items-center justify-center gap-2 rounded-[5px] bg-foreground px-4 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--console-blue)]';
export const secondary =
  'inline-flex h-8 items-center justify-center gap-2 rounded-[5px] border border-input px-3 text-xs text-foreground transition-colors hover:bg-secondary disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--console-blue)]';

export function formatTimestamp(value: string | null): string {
  if (!value) return 'Never';
  return new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export async function fetchRollouts(window: RolloutWindow): Promise<RolloutsPayload> {
  const response = await apiFetch(`/api/admin/rollouts?window=${encodeURIComponent(window)}`, {
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load rollouts.');
  return data as RolloutsPayload;
}

export async function mutateRollout(body: RolloutActionInput): Promise<{ flag: FeatureFlagRecord }> {
  const response = await apiFetch('/api/admin/rollouts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not save rollout change.');
  return data as { flag: FeatureFlagRecord };
}
