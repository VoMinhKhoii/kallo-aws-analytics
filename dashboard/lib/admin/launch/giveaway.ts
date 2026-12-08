import 'server-only';
import { sql } from 'drizzle-orm';
import type { AppDb } from '@/lib/admin/db/client';
import { LAUNCH_MISSING, PRIZE_RESULTS, type LaunchStatus, type LuckyHolder, type PrizeResult } from './shared';

export class LaunchError extends Error {}

function pgCode(error: unknown): string | null {
  for (let e: unknown = error, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, severity } = e as { code?: unknown; severity?: unknown };
    if (typeof code === 'string' && typeof severity === 'string') return code;
  }
  return null;
}

/** Missing launch tables, columns or functions become one plain message; anything else is rethrown. */
export function explainLaunchError(error: unknown): never {
  const code = pgCode(error);
  if (code === '42P01' || code === '42703' || code === '42883') throw new LaunchError(LAUNCH_MISSING);
  throw error;
}

const iso = (v: string | Date | null) => v === null ? null : new Date(v).toISOString();

export async function findLuckyHolders(db: AppDb, luckyNumber: number): Promise<LuckyHolder[]> {
  try {
    const rows = (await db.execute(sql`
      SELECT lp.user_id::text AS user_id, u.email, pp.display_name AS name, lp.enrolled_at, lp.from_waitlist,
        lp.prize_granted_at, lp.prize_granted_by_email, lp.prize_email_sent_at
      FROM public.launch_participants AS lp
      JOIN auth.users AS u ON u.id = lp.user_id
      LEFT JOIN public.public_profiles AS pp ON pp.user_id = lp.user_id
      WHERE lp.lucky_number = ${luckyNumber}
      ORDER BY lp.enrolled_at
      LIMIT 500
    `)) as unknown as { user_id: string; email: string | null; name: string | null; enrolled_at: string | Date; from_waitlist: boolean; prize_granted_at: string | Date | null; prize_granted_by_email: string | null; prize_email_sent_at: string | Date | null }[];
    return rows.map(r => ({ userId: r.user_id, email: r.email, name: r.name, enrolledAt: iso(r.enrolled_at)!, fromWaitlist: r.from_waitlist, prizeGrantedAt: iso(r.prize_granted_at), prizeGrantedByEmail: r.prize_granted_by_email, prizeEmailSentAt: iso(r.prize_email_sent_at) }));
  } catch (error) { explainLaunchError(error); }
}

export function parsePrizeResult(value: unknown): PrizeResult {
  if (typeof value === 'string' && (PRIZE_RESULTS as readonly string[]).includes(value)) return value as PrizeResult;
  throw new LaunchError(`Kallo answered with something unexpected (${String(value)}). Nothing is known to have changed; check the account before trying again.`);
}

export async function grantLaunchPrize(db: AppDb, email: string, adminEmail: string): Promise<PrizeResult> {
  try {
    const [row] = (await db.execute(sql`SELECT public.grant_launch_prize(${email}, ${adminEmail}) AS result`)) as unknown as { result: unknown }[];
    return parsePrizeResult(row?.result);
  } catch (error) {
    if (error instanceof LaunchError) throw error;
    explainLaunchError(error);
  }
}

export async function getLaunchStatus(db: AppDb): Promise<LaunchStatus> {
  try {
    const [settings] = (await db.execute(sql`SELECT launch_starts_at, launch_join_ends_at, waitlist_bonus_days, welcome_days FROM public.premium_settings WHERE id = 1`)) as unknown as { launch_starts_at: string | Date | null; launch_join_ends_at: string | Date | null; waitlist_bonus_days: number; welcome_days: number }[];
    const [counts] = (await db.execute(sql`
      SELECT count(*)::int AS enrolled,
        count(*) FILTER (WHERE from_waitlist)::int AS from_waitlist,
        count(*) FILTER (WHERE welcome_email_sent_at IS NULL)::int AS welcome_waiting,
        count(*) FILTER (WHERE prize_granted_at IS NOT NULL)::int AS prizes_granted,
        count(*) FILTER (WHERE prize_granted_at IS NOT NULL AND prize_email_sent_at IS NULL)::int AS prize_emails_waiting
      FROM public.launch_participants
    `)) as unknown as { enrolled: number; from_waitlist: number; welcome_waiting: number; prizes_granted: number; prize_emails_waiting: number }[];
    const missions = (await db.execute(sql`
      SELECT kind, status, count(*)::int AS n FROM public.launch_missions GROUP BY kind, status ORDER BY kind, status
    `)) as unknown as { kind: string; status: string; n: number }[];
    return {
      startsAt: iso(settings?.launch_starts_at ?? null),
      joinEndsAt: iso(settings?.launch_join_ends_at ?? null),
      waitlistBonusDays: settings?.waitlist_bonus_days ?? 0,
      trialDays: settings?.welcome_days ?? null,
      enrolled: counts.enrolled,
      fromWaitlist: counts.from_waitlist,
      welcomeWaiting: counts.welcome_waiting,
      prizesGranted: counts.prizes_granted,
      prizeEmailsWaiting: counts.prize_emails_waiting,
      missions: missions.map(m => ({ kind: m.kind, status: m.status, count: m.n })),
    };
  } catch (error) { explainLaunchError(error); }
}
