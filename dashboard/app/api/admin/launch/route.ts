import { z } from 'zod';
import { authorizeRequest } from '@/lib/auth';
import { withAdminDb, withAdminRead } from '@/lib/admin/db/client';
import { logDbFailure } from '@/lib/admin/db/errors';
import { getOperator } from '@/lib/admin/operator';
import { LaunchError, findLuckyHolders, getLaunchStatus, grantLaunchPrize } from '@/lib/admin/launch/giveaway';
import { LAUNCH_MISSING, MAX_LUCKY_NUMBER, describePrizeResult } from '@/lib/admin/launch/shared';

export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const lucky = z.coerce.number().int('Lucky numbers are whole numbers.').min(1, `Lucky numbers go from 1 to ${MAX_LUCKY_NUMBER}.`).max(MAX_LUCKY_NUMBER, `Lucky numbers go from 1 to ${MAX_LUCKY_NUMBER}.`);
const actionSchema = z.object({ action: z.literal('grant'), email: z.string().trim().toLowerCase().pipe(z.email('Use a real email address.')) });

function failed(error: unknown, what: string) {
  if (error instanceof z.ZodError) return json({ error: error.issues[0].message }, 400);
  if (error instanceof LaunchError) return error.message === LAUNCH_MISSING ? json({ error: error.message, code: 'LAUNCH_MISSING' }, 503) : json({ error: error.message }, 502);
  logDbFailure(`[admin/launch] ${what}`, error);
  return json({ error: `${what} did not work. Refresh and try again.` }, 502);
}

export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  try {
    const number = new URL(request.url).searchParams.get('lucky');
    if (number !== null) { const parsed = lucky.parse(number); return json({ holders: await withAdminRead(db => findLuckyHolders(db, parsed)) }); }
    return json({ status: await withAdminRead(getLaunchStatus) });
  } catch (error) { return failed(error, 'Loading the launch'); }
}

export async function POST(request: Request) {
  const access = authorizeRequest(request, { role: 'founder', sameOrigin: true });
  if ('response' in access) return access.response;
  const text = await request.text();
  if (text.length > 4096) return json({ error: 'Request too large.' }, 413);
  let input: z.output<typeof actionSchema>;
  try { input = actionSchema.parse(JSON.parse(text)); }
  catch (error) { return json({ error: error instanceof z.ZodError ? error.issues[0].message : 'Invalid request.' }, 400); }
  try {
    const result = await withAdminDb(async db => grantLaunchPrize(db, input.email, (await getOperator(db)).email));
    return json({ result, ...describePrizeResult(result, input.email) });
  } catch (error) { return failed(error, 'Granting the prize'); }
}
