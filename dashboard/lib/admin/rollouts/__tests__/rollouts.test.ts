import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { AppDb } from '../../db/client';
import { getPipelineComparison } from '../comparison';
import {
  RolloutError,
  featureFlagTablesExist,
  listFeatureFlagAudit,
  listFeatureFlags,
  undoFeatureFlagChange,
  updateFeatureFlag,
} from '../flags';
import {
  ROLLOUTS_MISSING,
  describeFlagState,
  parseRolloutWindow,
  rolloutActionSchema,
  updateRolloutInputSchema,
} from '../shared';
import { GET, POST } from '../../../../app/api/admin/rollouts/route';
import { createSessionToken } from '../../../auth';

const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  ana: '00000000-0000-4000-8000-000000000002',
  bao: '00000000-0000-4000-8000-000000000003',
  cam: '00000000-0000-4000-8000-000000000004',
};
const admin = { id: ids.admin, email: 'founder@kallo.fit' };

function rowsShape(db: ReturnType<typeof drizzle>): AppDb {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'execute') {
        return async (...args: unknown[]) =>
          (await (target.execute as (...a: unknown[]) => Promise<{ rows: unknown[] }>).apply(
            target,
            args
          )).rows;
      }
      if (prop === 'transaction') {
        return (fn: (tx: AppDb) => Promise<unknown>) =>
          target.transaction((tx) =>
            fn(rowsShape(tx as unknown as ReturnType<typeof drizzle>))
          );
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as unknown as AppDb;
}

const authSql = `
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (
    id uuid PRIMARY KEY,
    email text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  INSERT INTO auth.users (id, email) VALUES
    ('${ids.admin}', 'founder@kallo.fit'),
    ('${ids.ana}', 'ana@example.test'),
    ('${ids.bao}', 'bao@example.test'),
    ('${ids.cam}', 'cam@example.test');
`;

const featureFlagsSql = `
  CREATE TABLE public.feature_flags (
    key text PRIMARY KEY,
    label text NOT NULL,
    description text NOT NULL DEFAULT '',
    enabled boolean NOT NULL DEFAULT false,
    rollout_pct integer NOT NULL DEFAULT 0 CHECK (rollout_pct BETWEEN 0 AND 100),
    allow_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
    deny_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by_email text
  );
  CREATE TABLE public.feature_flag_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    flag_key text NOT NULL REFERENCES public.feature_flags(key) ON DELETE CASCADE,
    admin_user_id uuid NOT NULL,
    admin_email text NOT NULL,
    action text NOT NULL CHECK (action IN ('update', 'undo')),
    reason text NOT NULL,
    before_state jsonb NOT NULL,
    after_state jsonb NOT NULL,
    undone_at timestamptz,
    undone_by_email text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  INSERT INTO public.feature_flags (key, label, description, enabled, rollout_pct, allow_user_ids, deny_user_ids)
  VALUES (
    'meal_pipeline_v3',
    'Meal Pipeline v3 (Opus + Haiku)',
    'Single-call Opus parse, Haiku food-identity check, and 3-tier strict DB pricing.',
    true,
    50,
    ARRAY['${ids.ana}']::uuid[],
    '{}'::uuid[]
  );
`;

const telemetrySql = `
  CREATE TABLE public.pipeline_requests (
    id uuid PRIMARY KEY,
    replay_of_request_id uuid
  );
  CREATE TABLE public.pipeline_runs (
    id serial PRIMARY KEY,
    request_id text,
    user_id_hash text,
    pipeline_version text NOT NULL,
    total_ms integer NOT NULL,
    retry_count integer NOT NULL DEFAULT 0,
    matched_count integer NOT NULL DEFAULT 0,
    unmatched_count integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL
  );
  CREATE TABLE public.analysis_model_budget_events (
    id serial PRIMARY KEY,
    request_id text,
    request_count integer NOT NULL DEFAULT 0,
    cost_usd double precision,
    created_at timestamptz NOT NULL
  );
`;

async function createFixture(opts: { flags?: boolean; telemetry?: boolean } = {}) {
  const pg = new PGlite();
  await pg.exec(
    authSql +
      (opts.flags !== false ? featureFlagsSql : '') +
      (opts.telemetry ? telemetrySql : '')
  );
  return { pg, db: rowsShape(drizzle(pg)) };
}

test('shared parsers and state descriptions handle edge cases cleanly', () => {
  assert.equal(parseRolloutWindow('24h'), '24h');
  assert.equal(parseRolloutWindow('7d'), '7d');
  assert.equal(parseRolloutWindow('30d'), '30d');
  assert.equal(parseRolloutWindow('weird'), '7d');
  assert.equal(parseRolloutWindow(null), '7d');

  assert.equal(describeFlagState({ enabled: false, rolloutPct: 50 }), 'Off');
  assert.equal(describeFlagState({ enabled: true, rolloutPct: 0 }), 'On · 0% (overrides only)');
  assert.equal(describeFlagState({ enabled: true, rolloutPct: 50 }), 'On · 50%');
  assert.equal(describeFlagState({ enabled: true, rolloutPct: 100 }), 'On · 100%');

  const parsed = updateRolloutInputSchema.parse({
    kind: 'update',
    key: 'meal_pipeline_v3',
    enabled: true,
    rolloutPct: '25',
    allowEmails: ['ANA@example.test', 'ana@example.test'],
    denyEmails: [],
    reason: 'Dial to 25%',
  });
  assert.equal(parsed.rolloutPct, 25);
  assert.deepEqual(parsed.allowEmails, ['ana@example.test']);

  assert.throws(
    () =>
      rolloutActionSchema.parse({
        kind: 'update',
        key: 'meal_pipeline_v3',
        enabled: true,
        rolloutPct: 101,
        allowEmails: [],
        denyEmails: [],
        reason: 'Too high',
      }),
    /cannot exceed 100%/
  );
});

test('missing feature_flags migration degrades cleanly with ROLLOUTS_MISSING', async () => {
  const { db } = await createFixture({ flags: false, telemetry: false });
  assert.equal(await featureFlagTablesExist(db), false);

  await assert.rejects(
    updateFeatureFlag(
      admin,
      {
        kind: 'update',
        key: 'meal_pipeline_v3',
        enabled: true,
        rolloutPct: 50,
        allowEmails: [],
        denyEmails: [],
        reason: 'Before migration',
      },
      { db }
    ),
    (err: unknown) =>
      err instanceof RolloutError && err.status === 503 && err.message === ROLLOUTS_MISSING
  );

  const comparison = await getPipelineComparison(db, '7d');
  assert.equal(comparison.single.runs, 0);
  assert.equal(comparison.v2.runs, 0);
});

test('list, update, validation errors, and undo preserve exact state and audit history', async () => {
  const { db } = await createFixture({ flags: true });
  assert.equal(await featureFlagTablesExist(db), true);

  const initial = await listFeatureFlags(db);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].key, 'meal_pipeline_v3');
  assert.equal(initial[0].enabled, true);
  assert.equal(initial[0].rolloutPct, 50);
  assert.deepEqual(initial[0].allowUsers, [{ userId: ids.ana, email: 'ana@example.test' }]);
  assert.deepEqual(initial[0].denyUsers, []);

  // Overlap rejected
  await assert.rejects(
    updateFeatureFlag(
      admin,
      {
        kind: 'update',
        key: 'meal_pipeline_v3',
        enabled: true,
        rolloutPct: 50,
        allowEmails: ['ana@example.test'],
        denyEmails: ['ana@example.test'],
        reason: 'Conflict',
      },
      { db }
    ),
    (err: unknown) => err instanceof RolloutError && err.status === 400 && /both Always On/.test(err.message)
  );

  // Unknown email rejected
  await assert.rejects(
    updateFeatureFlag(
      admin,
      {
        kind: 'update',
        key: 'meal_pipeline_v3',
        enabled: true,
        rolloutPct: 50,
        allowEmails: ['ghost@example.test'],
        denyEmails: [],
        reason: 'Ghost account',
      },
      { db }
    ),
    (err: unknown) => err instanceof RolloutError && err.status === 400 && /ghost@example.test/.test(err.message)
  );

  // Unknown flag rejected
  await assert.rejects(
    updateFeatureFlag(
      admin,
      {
        kind: 'update',
        key: 'does_not_exist',
        enabled: false,
        rolloutPct: 0,
        allowEmails: [],
        denyEmails: [],
        reason: 'Missing flag',
      },
      { db }
    ),
    (err: unknown) => err instanceof RolloutError && err.status === 404
  );

  // Valid update
  const t1 = new Date('2026-12-14T04:00:00.000Z');
  const updated = await updateFeatureFlag(
    admin,
    {
      kind: 'update',
      key: 'meal_pipeline_v3',
      enabled: true,
      rolloutPct: 75,
      allowEmails: ['ana@example.test', 'bao@example.test'],
      denyEmails: ['cam@example.test'],
      reason: 'Ramp v3 to 75% after clean metrics',
    },
    { db, now: () => t1 }
  );

  assert.equal(updated.rolloutPct, 75);
  assert.equal(updated.updatedByEmail, 'founder@kallo.fit');
  assert.deepEqual(
    updated.allowUsers.map((u) => u.email),
    ['ana@example.test', 'bao@example.test']
  );
  assert.deepEqual(
    updated.denyUsers.map((u) => u.email),
    ['cam@example.test']
  );

  const auditAfterUpdate = await listFeatureFlagAudit(db, 10);
  assert.equal(auditAfterUpdate.length, 1);
  assert.equal(auditAfterUpdate[0].action, 'update');
  assert.deepEqual(auditAfterUpdate[0].beforeState, {
    enabled: true,
    rolloutPct: 50,
    allowUserIds: [ids.ana],
    denyUserIds: [],
  });
  assert.deepEqual(auditAfterUpdate[0].afterState, {
    enabled: true,
    rolloutPct: 75,
    allowUserIds: [ids.ana, ids.bao],
    denyUserIds: [ids.cam],
  });

  // Undo restores exact before_state
  const t2 = new Date('2026-12-14T04:10:00.000Z');
  const restored = await undoFeatureFlagChange(
    admin,
    auditAfterUpdate[0].id,
    'Revert to 50% while checking p95',
    { db, now: () => t2 }
  );
  assert.equal(restored.enabled, true);
  assert.equal(restored.rolloutPct, 50);
  assert.deepEqual(restored.allowUsers, [{ userId: ids.ana, email: 'ana@example.test' }]);
  assert.deepEqual(restored.denyUsers, []);

  // Double-undo rejected with 409
  await assert.rejects(
    undoFeatureFlagChange(admin, auditAfterUpdate[0].id, 'Undo again', { db, now: () => t2 }),
    (err: unknown) => err instanceof RolloutError && err.status === 409
  );

  // Audit now has newest 'undo' row + marked original 'update' row
  const auditAfterUndo = await listFeatureFlagAudit(db, 10);
  assert.equal(auditAfterUndo.length, 2);
  assert.equal(auditAfterUndo[0].action, 'undo');
  assert.equal(auditAfterUndo[0].afterState.rolloutPct, 50);
  assert.equal(auditAfterUndo[1].id, auditAfterUpdate[0].id);
  assert.equal(auditAfterUndo[1].undoneByEmail, 'founder@kallo.fit');
  assert.ok(auditAfterUndo[1].undoneAt);

  // Undoing an 'undo' row is rejected with 400
  await assert.rejects(
    undoFeatureFlagChange(admin, auditAfterUndo[0].id, 'Cannot undo undo', { db, now: () => t2 }),
    (err: unknown) => err instanceof RolloutError && err.status === 400
  );

  // Out-of-order undo is rejected until the newer change is undone first
  const t3 = new Date('2026-12-14T05:00:00.000Z');
  const t4 = new Date('2026-12-14T05:05:00.000Z');
  await updateFeatureFlag(
    admin,
    {
      kind: 'update',
      key: 'meal_pipeline_v3',
      enabled: true,
      rolloutPct: 60,
      allowEmails: [ 'ana@example.test' ],
      denyEmails: [],
      reason: 'First bump to 60%',
    },
    { db, now: () => t3 }
  );
  await updateFeatureFlag(
    admin,
    {
      kind: 'update',
      key: 'meal_pipeline_v3',
      enabled: true,
      rolloutPct: 80,
      allowEmails: [ 'ana@example.test' ],
      denyEmails: [],
      reason: 'Second bump to 80%',
    },
    { db, now: () => t4 }
  );
  const latestAudit = await listFeatureFlagAudit(db, 10);
  const bump80 = latestAudit[0];
  const bump60 = latestAudit[1];
  await assert.rejects(
    undoFeatureFlagChange(admin, bump60.id, 'Skip newer change', { db, now: () => t4 }),
    (err: unknown) => err instanceof RolloutError && err.status === 409 && /Undo that one first/.test(err.message)
  );
  await undoFeatureFlagChange(admin, bump80.id, 'Undo 80% first', { db, now: () => t4 });
  const afterBoth = await undoFeatureFlagChange(admin, bump60.id, 'Now undo 60%', { db, now: () => t4 });
  assert.equal(afterBoth.rolloutPct, 50);
});

test('rollouts API enforces founder auth and same-origin checks before touching the DB', async () => {
  Object.assign(process.env, {
    DASHBOARD_FOUNDER_USERNAME: 'founder',
    DASHBOARD_FOUNDER_PASSWORD: 'founder-password-12',
    DASHBOARD_REVIEWER_USERNAME: 'reviewer',
    DASHBOARD_REVIEWER_PASSWORD: 'reviewer-password-12',
    DASHBOARD_SESSION_SECRET: 'test-secret-at-least-thirty-two-characters',
  });

  const makeReq = (method: 'GET' | 'POST', role?: 'founder' | 'reviewer', origin = 'https://admin.kallo.fit') =>
    new Request('https://admin.kallo.fit/api/admin/rollouts', {
      method,
      headers: {
        Origin: origin,
        ...(role ? { Cookie: 'kallo_session=' + createSessionToken(role) } : {}),
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });

  assert.equal((await GET(makeReq('GET'))).status, 401);
  assert.equal((await GET(makeReq('GET', 'reviewer'))).status, 403);
  assert.equal((await POST(makeReq('POST'))).status, 401);
  assert.equal((await POST(makeReq('POST', 'reviewer'))).status, 403);
  assert.equal((await POST(makeReq('POST', 'founder', 'https://attacker.example'))).status, 403);
  assert.equal((await POST(makeReq('POST', 'founder'))).status, 400);
});

test('getPipelineComparison compares single vs v2, joins cost, and excludes replays and old runs', async () => {
  const { pg, db } = await createFixture({ flags: true, telemetry: true });
  const now = new Date('2026-12-14T12:00:00.000Z');

  const reqSingle1 = '10000000-0000-4000-8000-000000000001';
  const reqSingle2 = '10000000-0000-4000-8000-000000000002';
  const reqReplay = '10000000-0000-4000-8000-000000000003';
  const reqV2One = '10000000-0000-4000-8000-000000000004';
  const reqV2Two = '10000000-0000-4000-8000-000000000005';
  const reqOld = '10000000-0000-4000-8000-000000000006';

  await pg.exec(`
    INSERT INTO public.pipeline_requests (id, replay_of_request_id) VALUES
      ('${reqSingle1}', NULL),
      ('${reqSingle2}', NULL),
      ('${reqReplay}', '${reqSingle1}'),
      ('${reqV2One}', NULL),
      ('${reqV2Two}', NULL),
      ('${reqOld}', NULL);

    INSERT INTO public.pipeline_runs
      (request_id, user_id_hash, pipeline_version, total_ms, retry_count, matched_count, unmatched_count, created_at)
    VALUES
      ('${reqSingle1}', 'u1', 'single', 4000, 0, 4, 0, '2026-12-14T10:00:00.000Z'),
      ('${reqSingle2}', 'u2', 'single', 6000, 1, 3, 1, '2026-12-14T11:00:00.000Z'),
      ('${reqReplay}',  'u1', 'single', 99000, 3, 0, 5, '2026-12-14T11:30:00.000Z'),
      ('${reqV2One}',   'u3', 'v2',     8000, 0, 2, 2, '2026-12-14T10:30:00.000Z'),
      ('${reqV2Two}',   'u3', 'v2',     12000, 1, 2, 0, '2026-12-14T11:30:00.000Z'),
      ('${reqOld}',     'u9', 'single', 50000, 2, 0, 5, '2026-12-10T10:00:00.000Z');

    INSERT INTO public.analysis_model_budget_events (request_id, request_count, cost_usd, created_at) VALUES
      ('${reqSingle1}', 1, NULL,   '2026-12-14T09:59:57.000Z'),
      ('${reqSingle1}', 0, 0.0020, '2026-12-14T09:59:58.000Z'),
      ('${reqSingle1}', 0, 0.0005, '2026-12-14T10:00:00.000Z'),
      ('${reqSingle2}', 0, 0.0035, '2026-12-14T11:00:00.000Z'),
      ('${reqV2One}',   0, 0.0060, '2026-12-14T10:30:00.000Z'),
      ('${reqV2Two}',   0, 0.0080, '2026-12-14T11:30:00.000Z');
  `);

  const cmp = await getPipelineComparison(db, '24h', now);

  assert.equal(cmp.single.runs, 2);
  assert.equal(cmp.single.uniqueUsers, 2);
  assert.equal(cmp.single.p50Ms, 5000);
  assert.equal(cmp.single.over10sPct, 0);
  assert.equal(cmp.single.retryRatePct, 50);
  assert.equal(cmp.single.matchedRatePct, 87.5);
  // avg cost = (0.0025 + 0.0035) / 2 = 0.0030 -> $3.00 / 1k runs
  assert.ok(cmp.single.avgCostPer1kUsd != null);
  assert.ok(Math.abs(cmp.single.avgCostPer1kUsd - 3.0) < 1e-6);

  assert.equal(cmp.v2.runs, 2);
  assert.equal(cmp.v2.uniqueUsers, 1);
  assert.equal(cmp.v2.p50Ms, 10000);
  assert.equal(cmp.v2.over10sPct, 50);
  assert.equal(cmp.v2.retryRatePct, 50);
  assert.ok(cmp.v2.matchedRatePct != null);
  assert.ok(Math.abs(cmp.v2.matchedRatePct - (4 / 6) * 100) < 1e-6);
  // avg cost = (0.006 + 0.008) / 2 = 0.007 -> $7.00 / 1k runs
  assert.ok(cmp.v2.avgCostPer1kUsd != null);
  assert.ok(Math.abs(cmp.v2.avgCostPer1kUsd - 7.0) < 1e-6);
});

test('only the v3 reader accepts known model, effort and cache combinations with a version', () => {
  const readerConfig = { model: 'sonnet', effort: 'medium', cache: '5m' };
  const input = {
    kind: 'update', key: 'meal_pipeline_v3', enabled: true, rolloutPct: 50,
    reason: 'Compare costs', readerConfig, expectedUpdatedAt: new Date().toISOString(),
  };
  assert.equal(rolloutActionSchema.safeParse(input).success, true);
  for (const patch of [{ cache: '1d' }, { effort: 'high' }, { model: 'custom' }, { compact: true }]) {
    assert.equal(rolloutActionSchema.safeParse({ ...input, readerConfig: { ...readerConfig, ...patch } }).success, false);
  }
  assert.equal(rolloutActionSchema.safeParse({ ...input, key: 'other' }).success, false);
  assert.equal(rolloutActionSchema.safeParse({ ...input, expectedUpdatedAt: undefined }).success, false);
});

test('reader edits preserve unresolved overrides, reject stale writes, audit and undo the settings', async (t) => {
  const { db, pg } = await createFixture();
  t.after(() => pg.close());
  await pg.exec('UPDATE auth.users SET email = NULL');
  const [old] = await listFeatureFlags(db);
  assert.equal(old.readerConfig, undefined);
  const readerConfig = { model: 'sonnet', effort: 'medium', cache: '5m' } as const;
  const input = updateRolloutInputSchema.parse({
    kind: 'update', key: old.key, enabled: true, rolloutPct: 50, readerConfig,
    expectedUpdatedAt: old.updatedAt, keepOverrides: true, reason: 'Try Sonnet',
  });
  await assert.rejects(updateFeatureFlag(admin, input, { db }), { status: 503 });
  await pg.exec('ALTER TABLE "feature_flags" ADD COLUMN "reader_config" jsonb;');
  const defaults = { model: 'opus', effort: 'low', cache: '1h' };
  assert.deepEqual((await listFeatureFlags(db))[0].readerConfig, defaults);
  const edited = await updateFeatureFlag(admin, input, { db });
  assert.deepEqual(edited.readerConfig, readerConfig);
  assert.deepEqual(edited.allowUsers, old.allowUsers);
  assert.equal(edited.rolloutPct, old.rolloutPct);
  await assert.rejects(updateFeatureFlag(admin, input, { db }), { status: 409 });
  const audit = await listFeatureFlagAudit(db);
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].beforeState.readerConfig, defaults);
  assert.deepEqual(audit[0].afterState.readerConfig, readerConfig);
  assert.match(describeFlagState(audit[0].afterState), /Sonnet 5.5 · medium · cache 5m/);
  const restored = await undoFeatureFlagChange(admin, audit[0].id, 'Restore defaults', { db });
  assert.deepEqual(restored.readerConfig, defaults);
  assert.deepEqual(restored.allowUsers, old.allowUsers);
});

test('legacy rollout edits and pre-migration undo snapshots preserve the reader', async (t) => {
  const { db, pg } = await createFixture();
  t.after(() => pg.close());
  const input = updateRolloutInputSchema.parse({
    kind: 'update', key: 'meal_pipeline_v3', enabled: true, rolloutPct: 75, reason: 'Change audience',
  });
  await updateFeatureFlag(admin, input, { db });
  const [audit] = await listFeatureFlagAudit(db);
  const reader = { model: 'haiku', effort: 'low', cache: 'off' };
  await pg.exec(`ALTER TABLE feature_flags ADD COLUMN reader_config jsonb;
    UPDATE feature_flags SET reader_config = '${JSON.stringify(reader)}'::jsonb;`);
  const restored = await undoFeatureFlagChange(admin, audit.id, 'Restore rollout', { db });
  assert.deepEqual(restored.readerConfig, reader);
  assert.deepEqual((await updateFeatureFlag(admin, input, { db })).readerConfig, reader);
});
