import { z } from 'zod';
import { authorizeRequest } from '@/lib/auth';
import { connectAdminDb } from '@/lib/admin/db/client';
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
  console.error(`[admin/launch] ${what} failed`, error instanceof Error ? error.message : String(error));
  return json({ error: `${what} did not work. Refresh and try again.` }, 502);
}

export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  const connection = connectAdminDb();
  try {
    const number = new URL(request.url).searchParams.get('lucky');
    if (number !== null) return json({ holders: await findLuckyHolders(connection.db, lucky.parse(number)) });
    return json({ status: await getLaunchStatus(connection.db) });
  } catch (error) { return failed(error, 'Loading the launch'); }
  finally { await connection.close(); }
}

export async function POST(request: Request) {
  const access = authorizeRequest(request, { role: 'founder', sameOrigin: true });
  if ('response' in access) return access.response;
  const text = await request.text();
  if (text.length > 4096) return json({ error: 'Request too large.' }, 413);
  let input: z.output<typeof actionSchema>;
  try { input = actionSchema.parse(JSON.parse(text)); }
  catch (error) { return json({ error: error instanceof z.ZodError ? error.issues[0].message : 'Invalid request.' }, 400); }
  const connection = connectAdminDb();
  try {
    const operator = await getOperator(connection.db);
    const result = await grantLaunchPrize(connection.db, input.email, operator.email);
    return json({ result, ...describePrizeResult(result, input.email) });
  } catch (error) { return failed(error, 'Granting the prize'); }
  finally { await connection.close(); }
}
