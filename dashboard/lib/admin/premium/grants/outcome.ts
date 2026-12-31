import type { ParsedGiveInput } from '@/lib/admin/premium/grants/grant-input';
import type { AccountPlan } from '@/lib/admin/premium/targets/plan-sql';

const DAY = 86400000;

/** Free Premium with no end date. */
export const isLifetime = (a: { plan: AccountPlan; freeUntil: string | null }) => a.plan === 'complimentary' && !a.freeUntil;

/**
 * When a picked person's free Premium would end after a give, worked out the way
 * givePremium does. `already-*` means nothing changes; null means the length is not filled in yet.
 */
export function giveOutcome(a: { plan: AccountPlan; freeUntil: string | null }, length: ParsedGiveInput['length'], replace: boolean, now: number): Date | 'lifetime' | 'already-lifetime' | 'already-longer' | null {
  if (isLifetime(a) && (length.unit === 'lifetime' || !replace)) return 'already-lifetime';
  if (length.unit === 'lifetime') return 'lifetime';
  const left = a.freeUntil && !replace ? Date.parse(a.freeUntil) : 0;
  const end = length.unit === 'until' ? Date.parse(`${length.until}T23:59:59.999Z`) : Math.max(now, left) + length.days * DAY;
  if (!Number.isFinite(end)) return null;
  return left >= end ? 'already-longer' : new Date(end);
}
