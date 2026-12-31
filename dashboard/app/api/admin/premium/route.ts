import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { authorizeRequest } from '@/lib/auth';
import { withAdminDb, withAdminRead } from '@/lib/admin/db/client';
import { logFailure } from '@/lib/admin/db/errors';
import { getOperator } from '@/lib/admin/operator';
import { getOverview, listEndingSoon } from '@/lib/admin/premium/accounts/overview';
import { getEndingByDay, getPremiumTrend } from '@/lib/admin/premium/accounts/trend';
import { searchAccounts } from '@/lib/admin/premium/accounts/search';
import { getAccount } from '@/lib/admin/premium/accounts/lookup';
import { getWelcomeOffer, saveWelcomeOffer } from '@/lib/admin/premium/offer/offer';
import { offerInputSchema } from '@/lib/admin/premium/offer/offer-input';
import { listActivity } from '@/lib/admin/premium/activity/list-activity';
import { undoAction } from '@/lib/admin/premium/activity/undo';
import { whoSchema } from '@/lib/admin/premium/targets/who-input';
import { countWho } from '@/lib/admin/premium/targets/count-who';
import { giveInputSchema, endInputSchema } from '@/lib/admin/premium/grants/grant-input';
import { givePremium } from '@/lib/admin/premium/grants/give';
import { endFreePremium } from '@/lib/admin/premium/grants/end';
import { getLaunchSettings, saveLaunchSettings } from '@/lib/admin/launch/settings';
import { LaunchError } from '@/lib/admin/launch/giveaway';
import { launchSettingsInputSchema } from '@/lib/admin/launch/shared';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), input: z.object({ who: whoSchema, operation: z.enum(['give','end']) }) }),
  z.object({ action: z.literal('offer'), input: offerInputSchema }),
  z.object({ action: z.literal('launch'), input: launchSettingsInputSchema }),
  z.object({ action: z.literal('give'), input: giveInputSchema }),
  z.object({ action: z.literal('end'), input: endInputSchema }),
  z.object({ action: z.literal('undo'), input: z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(300) }) }),
]);

export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  try {
    const params = new URL(request.url).searchParams;
    const query = params.get('search');
    if (query !== null) {
      const term = z.string().trim().min(2).max(100).parse(query);
      return json(await withAdminRead(db => searchAccounts(db, term)));
    }
    const activityAction = params.get('activity');
    if (activityAction !== null) {
      const action = z.enum(['grant','end','offer','undo']).parse(activityAction);
      return json({ activity: await withAdminRead(db => listActivity(db, { action, limit: 100 })) });
    }
    const account = params.get('account');
    if (account) {
      const id = z.string().uuid().parse(account);
      return json(await withAdminRead(db => getAccount(db, id)));
    }
    const home = await withAdminRead(async db => {
      const [schema] = await db.execute(sql`SELECT to_regclass('public.premium_settings')::text AS settings, to_regclass('public.premium_grant_audit')::text AS audit`);
      if (!schema.settings || !schema.audit) return null;
      const overview = await getOverview(db);
      const offer = await getWelcomeOffer(db);
      const activity = await listActivity(db);
      const ending = await listEndingSoon(db);
      const trend = await getPremiumTrend(db);
      const endingByDay = await getEndingByDay(db);
      const launch = await getLaunchSettings(db);
      return { overview, offer, launch, activity, ending, trend, endingByDay };
    });
    return home ? json(home) : json({ error: 'The Premium migrations from Kallo PRs #414–415 have not been applied to the production database.', code: 'MIGRATIONS_REQUIRED' }, 503);
  } catch (error) {
    if (error instanceof z.ZodError) return json({ error: error.issues[0].message }, 400);
    logFailure('[admin/premium] Read', error);
    return json({ error: 'Premium data could not be loaded. Try refreshing.' }, 502);
  }
}

export async function POST(request: Request) {
  const access = authorizeRequest(request, { role: 'founder', sameOrigin: true });
  if ('response' in access) return access.response;
  if (Number(request.headers.get('content-length')) > 65536) return json({ error: 'Request too large.' }, 413);
  const text = await request.text();
  if (text.length > 65536) return json({ error: 'Request too large.' }, 413);
  let parsed: z.output<typeof actionSchema>;
  try { parsed = actionSchema.parse(JSON.parse(text)); }
  catch (error) { return json({ error: error instanceof z.ZodError ? error.issues[0].message : 'Invalid request.' }, 400); }
  try {
    if (parsed.action === 'preview') { const { who, operation } = parsed.input; return json(await withAdminRead(db => countWho(db, who, operation))); }
    const write = parsed;
    return await withAdminDb(async db => {
      const operator = await getOperator(db);
      switch (write.action) {
        case 'give': return json(await givePremium(operator, write.input, { db }));
        case 'end': return json(await endFreePremium(operator, write.input, { db }));
        case 'offer': await saveWelcomeOffer(operator, write.input, { db }); return json({ ok: true });
        case 'launch': return json({ launch: await saveLaunchSettings(operator, write.input, { db }) });
        case 'undo': return json(await undoAction(operator, write.input.id, write.input.reason, { db }));
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const safe = error instanceof LaunchError || /^(Pick a date|That action|Nothing to restore)/.test(message);
    if (!safe) logFailure(`[admin/premium] ${parsed.action}`, error);
    return json({ error: safe ? message : 'The action could not be completed. Refresh and try again.' }, safe ? 400 : 502);
  }
}
