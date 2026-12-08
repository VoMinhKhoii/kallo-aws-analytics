import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { AppDb } from '../../db/client';
import { LaunchError, findLuckyHolders, getLaunchStatus, grantLaunchPrize, parsePrizeResult } from '../../launch/giveaway';
import { getLaunchSettings, saveLaunchSettings } from '../../launch/settings';
import { LAUNCH_MISSING, PRIZE_RESULTS, describePrizeResult, launchSettingsInputSchema, fromVietnamInput, toVietnamInput, vietnamTime } from '../../launch/shared';
import { undoAction } from '../activity/undo';
import { getWelcomeOffer } from '../offer/offer';

const ids = { admin: '00000000-0000-4000-8000-000000000001', a: '00000000-0000-4000-8000-000000000002', b: '00000000-0000-4000-8000-000000000003', c: '00000000-0000-4000-8000-000000000004' };
const admin = { id: ids.admin, email: 'operator@example.test' };

function rowsShape(db: ReturnType<typeof drizzle>): AppDb {
  return new Proxy(db, {
    get(t, k) {
      if (k === 'execute') return async (...a: unknown[]) => (await (t.execute as Function).apply(t, a)).rows;
      if (k === 'transaction') return (fn: (tx: AppDb) => Promise<unknown>) => t.transaction(tx => fn(rowsShape(tx as unknown as ReturnType<typeof drizzle>)));
      const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v;
    },
  }) as unknown as AppDb;
}

const base = `
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.public_profiles (user_id uuid PRIMARY KEY, display_name text);
  CREATE TABLE public.premium_grant_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_user_id uuid NOT NULL REFERENCES auth.users(id),
    admin_email text NOT NULL, action text NOT NULL DEFAULT 'grant' CHECK (action IN ('grant','end','offer','undo')),
    scope text NOT NULL CHECK (scope IN ('users','group','everyone','offer')), mode text,
    days integer CHECK (days BETWEEN 1 AND 365), user_count integer NOT NULL,
    target_user_ids uuid[], expires_at timestamptz, reason text, details jsonb,
    undone_at timestamptz, undone_by_email text, created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.premium_settings (
    id smallint PRIMARY KEY CHECK (id = 1), welcome_enabled boolean NOT NULL DEFAULT true,
    welcome_days integer NOT NULL DEFAULT 14 CHECK (welcome_days BETWEEN 1 AND 365),
    welcome_auto_off_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), updated_by_email text
  );
  INSERT INTO auth.users (id, email) VALUES ('${ids.admin}', 'operator@example.test'), ('${ids.a}', 'ana@example.test'), ('${ids.b}', 'bao@example.test'), ('${ids.c}', 'cam@example.test');
  INSERT INTO public.public_profiles VALUES ('${ids.a}', 'Ana');
  INSERT INTO public.premium_settings (id, welcome_days) VALUES (1, 7);
`;
const launch = `
  ALTER TABLE public.premium_settings ADD COLUMN launch_starts_at timestamptz NULL, ADD COLUMN launch_join_ends_at timestamptz NULL, ADD COLUMN waitlist_bonus_days integer NOT NULL DEFAULT 0 CHECK (waitlist_bonus_days BETWEEN 0 AND 365);
  CREATE TABLE public.launch_participants (user_id uuid PRIMARY KEY REFERENCES auth.users(id), lucky_number smallint NOT NULL CHECK (lucky_number BETWEEN 1 AND 999), from_waitlist boolean NOT NULL DEFAULT false, enrolled_at timestamptz NOT NULL DEFAULT now(), welcome_email_sent_at timestamptz, prize_granted_at timestamptz, prize_granted_by_email text, prize_email_sent_at timestamptz);
  CREATE TABLE public.launch_missions (id serial PRIMARY KEY, user_id uuid, kind text, status text, starts_at timestamptz, ends_at timestamptz, completed_at timestamptz, reminder_email_sent_at timestamptz, completion_email_sent_at timestamptz, created_at timestamptz DEFAULT now());
  CREATE FUNCTION public.grant_launch_prize(p_email text, p_admin_email text) RETURNS text LANGUAGE plpgsql AS $$
  DECLARE uid uuid; granted timestamptz;
  BEGIN
    SELECT id INTO uid FROM auth.users WHERE lower(email) = lower(p_email);
    IF uid IS NULL THEN RETURN 'no_account'; END IF;
    SELECT prize_granted_at INTO granted FROM public.launch_participants WHERE user_id = uid;
    IF NOT FOUND THEN RETURN 'not_enrolled'; END IF;
    IF granted IS NOT NULL THEN RETURN 'already_granted'; END IF;
    UPDATE public.launch_participants SET prize_granted_at = now(), prize_granted_by_email = p_admin_email WHERE user_id = uid;
    RETURN 'granted';
  END $$;
  INSERT INTO public.launch_participants (user_id, lucky_number, from_waitlist, welcome_email_sent_at) VALUES ('${ids.a}', 42, true, now()), ('${ids.b}', 42, false, NULL);
  INSERT INTO public.launch_missions (user_id, kind, status) VALUES ('${ids.a}', 'log_meals', 'pending'), ('${ids.b}', 'log_meals', 'completed'), ('${ids.b}', 'invite_friends', 'pending');
`;

async function fixture(withLaunch = true) {
  const pg = new PGlite();
  await pg.exec(base + (withLaunch ? launch : ''));
  return { pg, db: rowsShape(drizzle(pg)) };
}

test('every prize result reads as plain words, and an unknown answer is refused', () => {
  const texts = PRIZE_RESULTS.map(r => describePrizeResult(r, 'ana@example.test'));
  assert.deepEqual(texts.map(t => t.ok), [true, false, false, false]);
  assert.match(texts[0].text, /within 15 minutes/);
  assert.match(texts[1].text, /sign up with that email first/);
  assert.match(texts[2].text, /not confirmed, or the launch engine has not run/);
  assert.match(texts[3].text, /already got the prize/);
  for (const r of PRIZE_RESULTS) assert.equal(parsePrizeResult(r), r);
  assert.throws(() => parsePrizeResult('weird'), LaunchError);
  assert.throws(() => parsePrizeResult(null), LaunchError);
});

test('lucky number lookup lists every holder, the prize goes through Kallo’s function with the admin email, and status counts it', async () => {
  const { db } = await fixture();
  const holders = await findLuckyHolders(db, 42);
  assert.deepEqual(holders.map(h => [h.email, h.name, h.fromWaitlist, h.prizeGrantedAt]), [['ana@example.test', 'Ana', true, null], ['bao@example.test', null, false, null]]);
  assert.deepEqual(await findLuckyHolders(db, 7), []);

  assert.equal(await grantLaunchPrize(db, 'ana@example.test', admin.email), 'granted');
  assert.equal(await grantLaunchPrize(db, 'ana@example.test', admin.email), 'already_granted');
  assert.equal(await grantLaunchPrize(db, 'cam@example.test', admin.email), 'not_enrolled');
  assert.equal(await grantLaunchPrize(db, 'ghost@example.test', admin.email), 'no_account');
  const after = (await findLuckyHolders(db, 42))[0];
  assert.equal(after.prizeGrantedByEmail, admin.email);
  assert.ok(after.prizeGrantedAt);

  const status = await getLaunchStatus(db);
  assert.deepEqual({ ...status, missions: undefined }, { startsAt: null, joinEndsAt: null, waitlistBonusDays: 0, trialDays: 7, enrolled: 2, fromWaitlist: 1, welcomeWaiting: 1, prizesGranted: 1, prizeEmailsWaiting: 1, missions: undefined });
  assert.deepEqual(status.missions, [{ kind: 'invite_friends', status: 'pending', count: 1 }, { kind: 'log_meals', status: 'completed', count: 1 }, { kind: 'log_meals', status: 'pending', count: 1 }]);
});

test('without Kallo’s launch migration every launch read and write says so plainly', async () => {
  const { db } = await fixture(false);
  const missing = (e: unknown) => e instanceof LaunchError && e.message === LAUNCH_MISSING;
  await assert.rejects(findLuckyHolders(db, 42), missing);
  await assert.rejects(grantLaunchPrize(db, 'ana@example.test', admin.email), missing);
  await assert.rejects(getLaunchStatus(db), missing);
  assert.equal(await getLaunchSettings(db), null);
  await assert.rejects(saveLaunchSettings(admin, { startsAt: 'now', joinEndsAt: null, waitlistBonusDays: 3, reason: 'Launch day' }, { db }), missing);
  assert.equal((await getWelcomeOffer(db)).days, 7, 'the welcome offer still reads');
});

test('launch settings save with the admin email and an audit entry, start now uses the server clock, and undo restores only the launch', async () => {
  const { db, pg } = await fixture();
  const now = new Date('2026-12-08T02:00:00.000Z');
  assert.throws(() => launchSettingsInputSchema.parse({ startsAt: null, joinEndsAt: null, waitlistBonusDays: 366, reason: 'too many' }), /At most 365/);
  const planned = launchSettingsInputSchema.parse({ startsAt: '2026-12-10T01:00:00.000Z', joinEndsAt: '2027-01-10T17:00:00.000Z', waitlistBonusDays: '3', reason: 'Plan the launch' });
  assert.deepEqual(await saveLaunchSettings(admin, planned, { db, now: () => now }), { startsAt: '2026-12-10T01:00:00.000Z', joinEndsAt: '2027-01-10T17:00:00.000Z', waitlistBonusDays: 3 });
  await assert.rejects(saveLaunchSettings(admin, { startsAt: 'now', joinEndsAt: now.toISOString(), waitlistBonusDays: 3, reason: 'Backwards' }, { db, now: () => now }), /after the start/);
  await saveLaunchSettings(admin, { startsAt: 'now', joinEndsAt: null, waitlistBonusDays: 5, reason: 'Go live' }, { db, now: () => now });
  assert.deepEqual(await getLaunchSettings(db), { startsAt: now.toISOString(), joinEndsAt: null, waitlistBonusDays: 5 });
  const [settings] = (await pg.query<{ updated_by_email: string; welcome_days: number }>('SELECT updated_by_email, welcome_days FROM premium_settings')).rows;
  assert.deepEqual(settings, { updated_by_email: admin.email, welcome_days: 7 });

  const audit = (await pg.query<{ id: string; action: string; scope: string; reason: string; details: { launch: unknown } }>('SELECT id, action, scope, reason, details FROM premium_grant_audit ORDER BY created_at, reason')).rows;
  assert.equal(audit.length, 2);
  const live = audit.find(a => a.reason === 'Go live')!;
  assert.deepEqual([live.action, live.scope], ['offer', 'offer']);
  assert.deepEqual(live.details.launch, { before: { startsAt: '2026-12-10T01:00:00.000Z', joinEndsAt: '2027-01-10T17:00:00.000Z', waitlistBonusDays: 3 }, after: { startsAt: now.toISOString(), joinEndsAt: null, waitlistBonusDays: 5 } });

  await pg.query('UPDATE premium_settings SET welcome_days = 10');
  await undoAction(admin, live.id, 'Started too early', { db, now: () => now });
  assert.deepEqual(await getLaunchSettings(db), { startsAt: '2026-12-10T01:00:00.000Z', joinEndsAt: '2027-01-10T17:00:00.000Z', waitlistBonusDays: 3 });
  assert.equal((await getWelcomeOffer(db)).days, 10, 'undoing a launch change leaves the welcome offer alone');
});

test('an older launch change cannot be undone while a later one is in force', async () => {
  const { db, pg } = await fixture();
  const at = (minute: number) => ({ db, now: () => new Date(Date.UTC(2026, 11, 10, 2, minute)) });
  await saveLaunchSettings(admin, { startsAt: 'now', joinEndsAt: null, waitlistBonusDays: 0, reason: 'Start' }, at(0));
  const started = await getLaunchSettings(db);
  await saveLaunchSettings(admin, { startsAt: started!.startsAt, joinEndsAt: '2027-01-10T17:00:00.000Z', waitlistBonusDays: 0, reason: 'Set the deadline' }, at(5));
  const idOf = async (reason: string) => (await pg.query<{ id: string }>('SELECT id FROM premium_grant_audit WHERE reason = $1', [reason])).rows[0].id;

  await assert.rejects(undoAction(admin, await idOf('Start'), 'Too early', at(6)), /^Error: That action .*later launch change/);
  assert.equal((await getLaunchSettings(db))!.joinEndsAt, '2027-01-10T17:00:00.000Z');
  await undoAction(admin, await idOf('Set the deadline'), 'Wrong date', at(7));
  await undoAction(admin, await idOf('Start'), 'Too early', at(8));
  assert.deepEqual(await getLaunchSettings(db), { startsAt: null, joinEndsAt: null, waitlistBonusDays: 0 });
});

test('launch times are typed and shown in Vietnam time, whatever zone the computer is in', () => {
  assert.equal(fromVietnamInput('2026-12-20T09:00'), '2026-12-20T02:00:00.000Z');
  assert.equal(fromVietnamInput('2026-12-20T00:30'), '2026-12-19T17:30:00.000Z');
  assert.equal(fromVietnamInput(''), null);
  assert.equal(toVietnamInput('2026-12-19T17:30:00.000Z'), '2026-12-20T00:30');
  assert.equal(toVietnamInput(null), '');
  assert.equal(vietnamTime('2026-12-19T17:30:00.000Z'), '20 Dec 2026, 00:30 Vietnam time');
});
