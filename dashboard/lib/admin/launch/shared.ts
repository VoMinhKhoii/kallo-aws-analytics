import { z } from 'zod';

export const LAUNCH_MISSING = 'The launch tables are not in the database yet.';
export const MAX_LUCKY_NUMBER = 999;

export const PRIZE_RESULTS = ['granted', 'no_account', 'not_enrolled', 'already_granted'] as const;
export type PrizeResult = (typeof PRIZE_RESULTS)[number];

export function describePrizeResult(result: PrizeResult, email: string): { ok: boolean; text: string } {
  switch (result) {
    case 'granted': return { ok: true, text: `Prize granted to ${email}: 30 days of Premium after their current Premium. The prize email goes out within 15 minutes.` };
    case 'no_account': return { ok: false, text: `${email} has no Kallo account. They need to sign up with that email first.` };
    case 'not_enrolled': return { ok: false, text: `${email} is not in the launch yet. Their account is not confirmed, or the launch engine has not run since they joined.` };
    case 'already_granted': return { ok: false, text: `${email} already got the prize. Nothing changed.` };
  }
}

export interface LuckyHolder { userId: string; email: string | null; name: string | null; enrolledAt: string; fromWaitlist: boolean; prizeGrantedAt: string | null; prizeGrantedByEmail: string | null; prizeEmailSentAt: string | null }

export interface LaunchStatus {
  startsAt: string | null;
  joinEndsAt: string | null;
  waitlistBonusDays: number;
  trialDays: number | null;
  enrolled: number;
  fromWaitlist: number;
  welcomeWaiting: number;
  prizesGranted: number;
  prizeEmailsWaiting: number;
  missions: { kind: string; status: string; count: number }[];
}

// The launch runs on Vietnam time (UTC+7, no daylight saving), whatever zone the
// founder's computer is in. These turn a datetime-local value into an instant and back.
export const fromVietnamInput = (value: string) => value ? new Date(`${value}+07:00`).toISOString() : null;
export const toVietnamInput = (iso: string | null) => iso ? new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 16) : '';
export const vietnamTime = (iso: string) => `${new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' })} Vietnam time`;

export interface LaunchSettings { startsAt: string | null; joinEndsAt: string | null; waitlistBonusDays: number }

export const launchSettingsInputSchema = z.object({
  startsAt: z.union([z.literal('now'), z.iso.datetime({ offset: true, message: 'Pick a real date and time.' }), z.null()]),
  joinEndsAt: z.iso.datetime({ offset: true, message: 'Pick a real date and time.' }).nullable(),
  waitlistBonusDays: z.coerce.number().int('Days must be a whole number.').min(0, 'At least 0 days.').max(365, 'At most 365 days.'),
  reason: z.string().trim().min(3, 'Say why, in a few words.').max(300, 'Keep the reason under 300 characters.'),
});
export type LaunchSettingsInput = z.input<typeof launchSettingsInputSchema>;
