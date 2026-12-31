import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { getAlertStatus } from '../alert-status';

test('Alert status lists enabled policies, firing first with their earliest open time', async t => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const previous = process.env.GOOGLE_MONITORING_CREDENTIALS;
  process.env.GOOGLE_MONITORING_CREDENTIALS = JSON.stringify({ client_email: 'reader@example.test', private_key: key });
  t.after(() => { if (previous === undefined) delete process.env.GOOGLE_MONITORING_CREDENTIALS; else process.env.GOOGLE_MONITORING_CREDENTIALS = previous; });
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'isolated-test-token' });
    if (url.pathname.endsWith('/alertPolicies')) return Response.json({ alertPolicies: [
      { name: 'p/1', displayName: 'Home page' }, { name: 'p/2', displayName: 'Server errors', enabled: true }, { name: 'p/3', displayName: 'Old', enabled: false },
    ] });
    assert.equal(url.searchParams.get('filter'), 'state="OPEN"');
    return Response.json({ alerts: [
      { openTime: '2026-12-30T17:30:00Z', policy: { name: 'p/2' } }, { openTime: '2026-12-30T17:23:52Z', policy: { name: 'p/2' } },
    ] });
  });
  assert.deepEqual(await getAlertStatus(true), [
    { name: 'Server errors', firingSince: '2026-12-30T17:23:52Z' },
    { name: 'Home page', firingSince: null },
  ]);
});
