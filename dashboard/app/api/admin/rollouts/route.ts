import { z } from 'zod';
import { authorizeRequest } from '@/lib/auth';
import { connectAdminDb } from '@/lib/admin/db/client';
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
  console.error(
    `[admin/rollouts] ${what} failed`,
    error instanceof Error ? error.message : String(error)
  );
  return json({ error: `${what} did not work. Refresh and try again.` }, 502);
}

export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;

  const window = parseRolloutWindow(new URL(request.url).searchParams.get('window'));
  const connection = connectAdminDb();
  try {
    const [flagsReady, comparison] = await Promise.all([
      featureFlagTablesExist(connection.db),
      getPipelineComparison(connection.db, window),
    ]);
    const [flags, audit] = flagsReady
      ? await Promise.all([
          listFeatureFlags(connection.db),
          listFeatureFlagAudit(connection.db, 25),
        ])
      : [[], []];
    const payload: RolloutsPayload = { flagsReady, flags, audit, comparison, window };
    return json(payload);
  } catch (error) {
    return failed(error, 'Loading rollouts');
  } finally {
    await connection.close();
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

  const connection = connectAdminDb();
  try {
    const operator = await getOperator(connection.db);
    const flag =
      input.kind === 'update'
        ? await updateFeatureFlag(operator, input, { db: connection.db })
        : await undoFeatureFlagChange(operator, input.auditId, input.reason, {
            db: connection.db,
          });
    return json({ flag });
  } catch (error) {
    return failed(error, input.kind === 'update' ? 'Saving rollout' : 'Undoing rollout');
  } finally {
    await connection.close();
  }
}
