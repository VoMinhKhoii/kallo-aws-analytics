import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { withAdminDb, withAdminRead } from '../client';
import { logDbFailure, postgresError } from '../errors';
import { getLiveMetrics } from '../../live-metrics';
import { POST } from '../../../../app/api/admin/premium/route';
import { createSessionToken } from '../../../auth';
import { serve } from './serve';

const ids = { admin: '00000000-0000-4000-8000-000000000001', friend: '00000000-0000-4000-8000-000000000002' };

/** Points DATABASE_URL, which withAdminDb uses outside Workers, at a fresh database. */
async function database(t: test.TestContext, setup = '') {
  const pg = new PGlite();
  await pg.exec(`CREATE TABLE notes (body text); ${setup}`);
  const { url } = await serve(pg);
  const before = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  t.after(() => { if (before === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = before; });
  return pg;
}
function logged(t: test.TestContext) {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...parts: unknown[]) => { lines.push(parts.join(' ')); });
  return lines;
}

test('reads cannot write, and their settings never outlive the read', async t => {
  const pg = await database(t);
  await assert.rejects(withAdminRead(db => db.execute(sql`INSERT INTO notes VALUES ('no')`)), e => postgresError(e)?.code === '25006');
  const inside = await withAdminRead(async db => (await db.execute(sql`SELECT current_setting('statement_timeout') AS timeout, current_setting('transaction_read_only') AS read_only`))[0], { timeoutMs: 20_000 });
  assert.deepEqual({ ...inside }, { timeout: '20s', read_only: 'on' });
  // The pool hands this same session to the next caller, so nothing may stick to it.
  const { rows } = await pg.query(`SELECT current_setting('statement_timeout') AS timeout, current_setting('default_transaction_read_only') AS read_only`);
  assert.deepEqual(rows[0], { timeout: '0', read_only: 'off' });
  await withAdminDb(db => db.execute(sql`INSERT INTO notes VALUES ('yes')`));
  assert.equal((await pg.query('SELECT * FROM notes')).rows.length, 1);
});

test('a failure logs the database reason without the query or its values', async t => {
  await database(t);
  const lines = logged(t);
  await assert.rejects(withAdminDb(db => db.execute(sql`INSERT INTO missing VALUES (${'ana@example.test'})`)), e => { logDbFailure('[test] Save', e); return true; });
  assert.deepEqual(lines, ['[test] Save failed 42P01 relation "missing" does not exist']);
});

test('one failed metric leaves the others readable', async t => {
  await database(t, `CREATE SCHEMA analytics; CREATE TABLE analytics.v_meals (logged_at timestamptz, user_hash text);`);
  const lines = logged(t);
  const { data, errors } = await getLiveMetrics(['ai_model_window', 'dau_wau'], '2026-12-01', '2026-12-02');
  assert.ok(errors.ai_model_window);
  assert.equal(data.dau_wau?.length, 2);
  assert.match(lines.join('\n'), /\[metrics\] ai_model_window failed 42P01/);
});

test('the Premium form gives days to a selected account through the route', async t => {
  const pg = await database(t, `CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
    CREATE TABLE entitlement_grants (id uuid DEFAULT gen_random_uuid(), user_id uuid, entitlement_key text, source text, environment text, product_id text, starts_at timestamptz, expires_at timestamptz, status text, will_renew boolean, external_ref text, canceled_by_action uuid, updated_at timestamptz);
    CREATE TABLE premium_grant_audit (id uuid, admin_user_id uuid, admin_email text, action text, scope text, mode text, days integer, user_count integer, target_user_ids uuid[], expires_at timestamptz, reason text, details jsonb, undone_at timestamptz, undone_by_email text, created_at timestamptz);
    INSERT INTO auth.users VALUES ('${ids.admin}', 'operator@example.test'), ('${ids.friend}', 'friend@example.test');`);
  const env = { ADMIN_EMAILS: 'operator@example.test', DASHBOARD_ADMIN_EMAIL: '', DASHBOARD_FOUNDER_USERNAME: 'founder', DASHBOARD_FOUNDER_PASSWORD: 'founder-test-password', DASHBOARD_REVIEWER_USERNAME: 'reviewer', DASHBOARD_REVIEWER_PASSWORD: 'reviewer-test-password', DASHBOARD_SESSION_SECRET: 'x'.repeat(40) };
  const before = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const send = (body: unknown) => POST(new Request('http://localhost/api/admin/premium', { method: 'POST', headers: { Origin: 'http://localhost', Cookie: 'kallo_session=' + createSessionToken('founder'), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const who = { kind: 'users', userIds: [ids.friend] };
  const preview = await send({ action: 'preview', input: { who, operation: 'give' } });
  assert.deepEqual(await preview.json(), { accounts: 1, payingSkipped: 0 });
  const saved = await send({ action: 'give', input: { who, mode: 'extend', reason: 'friends', length: { unit: 'days', days: 60 } } });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).userCount, 1);
  const { rows } = await pg.query('SELECT target_user_ids, days FROM premium_grant_audit');
  assert.deepEqual(rows, [{ target_user_ids: [ids.friend], days: 60 }]);
});
