import test from 'node:test';
import assert from 'node:assert/strict';
import { GET, POST } from '../../../../app/api/admin/premium/route';
import { createSessionToken } from '../../../auth';
import { database } from '../../db/__tests__/serve';

const ids = { admin: '00000000-0000-4000-8000-000000000001', friend: '00000000-0000-4000-8000-000000000002' };

function signIn(t: test.TestContext) {
  const env = { ADMIN_EMAILS: 'operator@example.test', DASHBOARD_ADMIN_EMAIL: '', DASHBOARD_FOUNDER_USERNAME: 'founder', DASHBOARD_FOUNDER_PASSWORD: 'founder-test-password', DASHBOARD_REVIEWER_USERNAME: 'reviewer', DASHBOARD_REVIEWER_PASSWORD: 'reviewer-test-password', DASHBOARD_SESSION_SECRET: 'x'.repeat(40) };
  const before = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
}

test('the Premium form gives days to a selected account through the route', async t => {
  const pg = await database(t, `CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
    CREATE TABLE entitlement_grants (id uuid DEFAULT gen_random_uuid(), user_id uuid, entitlement_key text, source text, environment text, product_id text, starts_at timestamptz, expires_at timestamptz, status text, will_renew boolean, external_ref text, canceled_by_action uuid, updated_at timestamptz);
    CREATE TABLE premium_grant_audit (id uuid, admin_user_id uuid, admin_email text, action text, scope text, mode text, days integer, user_count integer, target_user_ids uuid[], expires_at timestamptz, reason text, details jsonb, undone_at timestamptz, undone_by_email text, created_at timestamptz);
    INSERT INTO auth.users VALUES ('${ids.admin}', 'operator@example.test'), ('${ids.friend}', 'friend@example.test');`);
  signIn(t);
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

test('a bad Premium search is refused without a database, and missing migrations are named', async t => {
  signIn(t);
  const get = (query: string) => GET(new Request('http://localhost/api/admin/premium' + query, { headers: { Cookie: 'kallo_session=' + createSessionToken('founder') } }));
  await database(t);
  const live = process.env.DATABASE_URL;
  // Nothing listens here: reaching for the database would answer 502.
  process.env.DATABASE_URL = 'postgres://nobody:none@127.0.0.1:1/none';
  assert.equal((await get('?search=a')).status, 400);
  process.env.DATABASE_URL = live;
  const home = await get('');
  assert.equal(home.status, 503);
  assert.equal((await home.json()).code, 'MIGRATIONS_REQUIRED');
});
