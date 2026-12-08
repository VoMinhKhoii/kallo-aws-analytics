import 'server-only';
import { sql } from 'drizzle-orm';
import type { AppDb } from '@/lib/admin/db/client';
import type { AdminUser } from '@/lib/admin/operator';
import { recordAudit } from '@/lib/admin/premium/activity/audit';
import { LaunchError, explainLaunchError } from './giveaway';
import { LAUNCH_MISSING, type LaunchSettings } from './shared';

export async function launchColumnsExist(db: AppDb): Promise<boolean> {
  const [row] = (await db.execute(sql`
    SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'premium_settings' AND column_name IN ('launch_starts_at', 'launch_join_ends_at', 'waitlist_bonus_days')
  `)) as unknown as { n: number }[];
  return row?.n === 3;
}

/** null when Kallo's launch migration is not on this database yet. */
export async function getLaunchSettings(db: AppDb): Promise<LaunchSettings | null> {
  if (!await launchColumnsExist(db)) return null;
  const [row] = (await db.execute(sql`SELECT launch_starts_at, launch_join_ends_at, waitlist_bonus_days FROM public.premium_settings WHERE id = 1`)) as unknown as { launch_starts_at: string | Date | null; launch_join_ends_at: string | Date | null; waitlist_bonus_days: number }[];
  return { startsAt: row?.launch_starts_at ? new Date(row.launch_starts_at).toISOString() : null, joinEndsAt: row?.launch_join_ends_at ? new Date(row.launch_join_ends_at).toISOString() : null, waitlistBonusDays: row?.waitlist_bonus_days ?? 0 };
}

/** Writes the launch columns only (no audit); shared by save and undo. */
export async function writeLaunchSettings(db: AppDb, next: LaunchSettings, byEmail: string, now: Date): Promise<void> {
  try {
    await db.execute(sql`
      INSERT INTO public.premium_settings (id, launch_starts_at, launch_join_ends_at, waitlist_bonus_days, updated_at, updated_by_email)
      VALUES (1, ${next.startsAt}::timestamptz, ${next.joinEndsAt}::timestamptz, ${next.waitlistBonusDays}, ${now.toISOString()}::timestamptz, ${byEmail})
      ON CONFLICT (id) DO UPDATE SET launch_starts_at = EXCLUDED.launch_starts_at, launch_join_ends_at = EXCLUDED.launch_join_ends_at, waitlist_bonus_days = EXCLUDED.waitlist_bonus_days,
        updated_at = EXCLUDED.updated_at, updated_by_email = EXCLUDED.updated_by_email
    `);
  } catch (error) { explainLaunchError(error); }
}

/** Saves the launch settings and records before/after in Activity, so the change can be undone. */
export async function saveLaunchSettings(
  admin: AdminUser,
  input: { startsAt: 'now' | string | null; joinEndsAt: string | null; waitlistBonusDays: number; reason: string },
  deps: { db: AppDb; now?: () => Date },
): Promise<LaunchSettings> {
  const now = deps.now?.() ?? new Date();
  const next: LaunchSettings = { startsAt: input.startsAt === 'now' ? now.toISOString() : input.startsAt ? new Date(input.startsAt).toISOString() : null, joinEndsAt: input.joinEndsAt ? new Date(input.joinEndsAt).toISOString() : null, waitlistBonusDays: input.waitlistBonusDays };
  if (next.startsAt && next.joinEndsAt && next.joinEndsAt <= next.startsAt) throw new LaunchError('The last join date has to be after the start.');
  await deps.db.transaction(async tx => {
    const db = tx as unknown as AppDb;
    const before = await getLaunchSettings(db);
    if (!before) throw new LaunchError(LAUNCH_MISSING);
    await writeLaunchSettings(db, next, admin.email, now);
    await recordAudit(db, admin, { id: crypto.randomUUID(), action: 'offer', scope: 'offer', userCount: 0, reason: input.reason, details: { launch: { before, after: next } } }, now);
  });
  return next;
}
