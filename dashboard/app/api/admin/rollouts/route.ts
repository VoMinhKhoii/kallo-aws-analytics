import { z } from 'zod';
import { authorizeRequest } from '@/lib/auth';
import { withAdminDb, withAdminRead } from '@/lib/admin/db/client';
import { logDbFailure } from '@/lib/admin/db/errors';
import { getOperator } from '@/lib/admin/operator';
import { getPipelineComparison } from '@/lib/admin/rollouts/comparison';
import {
  RolloutError,
  featureFlagTablesExist,
  listFeatureFlagAudit,
  listFeatureFlags,
  undoFeatureFlagChange,
  updateFeatureFlag,
} from '@/lib/admin/rollouts/flags';
import {
  parseRolloutWindow,
  rolloutActionSchema,
  type RolloutsPayload,
} from '@/lib/admin/rollouts/shared';

export const dynamic = 'force-dynamic';

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });

function failed(error: unknown, what: string) {
  if (error instanceof z.ZodError) return json({ error: error.issues[0].message }, 400);
  if (error instanceof RolloutError) {
    return json(
      { error: error.message, ...(error.code ? { code: error.code } : {}) },
      error.status
    );
  }
  logDbFailure(`[admin/rollouts] ${what}`, error);
  return json({ error: `${what} did not work. Refresh and try again.` }, 502);
}

export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;

  const window = parseRolloutWindow(new URL(request.url).searchParams.get('window'));
  try {
    const payload = await withAdminRead(async (db): Promise<RolloutsPayload> => {
      const [flagsReady, comparison] = await Promise.all([
        featureFlagTablesExist(db),
        getPipelineComparison(db, window),
      ]);
      const [flags, audit] = flagsReady
        ? await Promise.all([listFeatureFlags(db), listFeatureFlagAudit(db, 25)])
        : [[], []];
      return { flagsReady, flags, audit, comparison, window };
    });
    return json(payload);
  } catch (error) {
    return failed(error, 'Loading rollouts');
  }
}

export async function POST(request: Request) {
  const access = authorizeRequest(request, { role: 'founder', sameOrigin: true });
  if ('response' in access) return access.response;

  const text = await request.text();
  if (text.length > 16384) return json({ error: 'Request too large.' }, 413);

  let input: z.output<typeof rolloutActionSchema>;
  try {
    input = rolloutActionSchema.parse(JSON.parse(text));
  } catch (error) {
    return json(
      { error: error instanceof z.ZodError ? error.issues[0].message : 'Invalid request.' },
      400
    );
  }

  try {
    const flag = await withAdminDb(async (db) => {
      const operator = await getOperator(db);
      return input.kind === 'update'
        ? updateFeatureFlag(operator, input, { db })
        : undoFeatureFlagChange(operator, input.auditId, input.reason, { db });
    });
    return json({ flag });
  } catch (error) {
    return failed(error, input.kind === 'update' ? 'Saving rollout' : 'Undoing rollout');
  }
}
