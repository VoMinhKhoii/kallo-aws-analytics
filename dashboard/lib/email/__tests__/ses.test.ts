import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { providers, sendAll, type Outgoing } from '../providers';

const message = (to: string): Outgoing => ({ to, subject: 'Kallo đã ra mắt', html: '<p>Xin chào</p>', text: 'Xin chào', unsubscribeUrl: 'https://admin.example/u?t=1' });

function env() {
  process.env.SES_ACCESS_KEY_ID = 'AKIDEXAMPLE';
  process.env.SES_SECRET_ACCESS_KEY = 'secret-example';
  delete process.env.SES_REGION;
}

interface Call { url: string; headers: Record<string, string>; body: { FromEmailAddress: string; Destination: { ToAddresses: string[] }; ReplyToAddresses: string[]; Content: { Simple: { Subject: { Data: string }; Headers: { Name: string; Value: string }[] } } } }
function fakeSes(reply: (to: string) => Response) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const call = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) } as Call;
    calls.push(call);
    return reply(call.body.Destination.ToAddresses[0]);
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const refusal = (type: string, status: number) => Response.json({ message: `${type} happened` }, { status, headers: { 'x-amzn-ErrorType': `${type}:http://internal.amazon.com/` } });

test('SES is offered first for campaigns, and only once both keys are set', () => {
  env();
  const [first] = providers();
  assert.deepEqual([first.id, first.configured, first.bulkAllowed, first.from], ['ses', true, true, 'Kallo <notifications@mail.kallo.fit>']);
  delete process.env.SES_SECRET_ACCESS_KEY;
  assert.equal(providers()[0].configured, false);
});

test('each person gets their own signed SES email with one-click unsubscribe', async () => {
  env();
  const { calls, fetcher } = fakeSes(to => Response.json({ MessageId: `id-${to}` }));
  const results = await sendAll('ses', [message('a@example.test'), message('b@example.test')], fetcher);

  assert.deepEqual(results, [{ status: 'sent', messageId: 'id-a@example.test' }, { status: 'sent', messageId: 'id-b@example.test' }]);
  assert.deepEqual(calls.map(c => c.body.Destination.ToAddresses), [['a@example.test'], ['b@example.test']]);
  const [{ url, headers, body }] = calls;
  assert.equal(url, 'https://email.ap-southeast-1.amazonaws.com/v2/email/outbound-emails');
  assert.match(headers.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-southeast-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
  assert.equal(body.FromEmailAddress, 'Kallo <notifications@mail.kallo.fit>');
  assert.equal(body.Content.Simple.Subject.Data, 'Kallo đã ra mắt');
  assert.deepEqual(body.Content.Simple.Headers, [
    { Name: 'List-Unsubscribe', Value: '<https://admin.example/u?t=1>' },
    { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
  ]);
});

test('SES refusals: over the limit waits, a broken account stops the campaign, a bad address fails alone', async () => {
  env();
  const replies: Record<string, Response> = {
    'throttled@example.test': refusal('TooManyRequestsException', 429),
    'quota@example.test': refusal('LimitExceededException', 400),
    'paused@example.test': refusal('SendingPausedException', 400),
    'domain@example.test': refusal('MailFromDomainNotVerifiedException', 400),
    'key@example.test': refusal('AccessDeniedException', 403),
    'unverified@example.test': Response.json({ message: 'Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-1: notifications@mail.kallo.fit' }, { status: 400, headers: { 'x-amzn-ErrorType': 'MessageRejected' } }),
    'bad@example.test': refusal('MessageRejected', 400),
  };
  const { fetcher } = fakeSes(to => replies[to]);
  const results = await sendAll('ses', Object.keys(replies).map(message), fetcher);

  assert.deepEqual(results.map(r => r.status), ['retry', 'retry', 'blocked', 'blocked', 'blocked', 'blocked', 'failed']);
  assert.match((results[6] as { error: string }).error, /^Amazon SES 400: MessageRejected: MessageRejected happened$/);
});

test('a lost connection fails the email instead of sending it twice', async () => {
  env();
  const fetcher = (async () => { throw new Error('socket closed'); }) as unknown as typeof fetch;
  assert.deepEqual(await sendAll('ses', [message('a@example.test')], fetcher), [{ status: 'failed', error: 'Could not reach Amazon SES: socket closed' }]);
});

test('the SES migration keeps every campaign and its sends, and only allows known senders', () => {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../../../migrations/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const run = (file: string) => db.exec(readFileSync(new URL(file, dir), 'utf8'));
  files.filter(f => f < '0003').forEach(run);
  db.exec(`INSERT INTO email_campaigns (id, name, status, content, audience, provider, sender, total, created_at, updated_at, started_at, finished_at, paused)
    VALUES ('c1', 'Launch', 'sending', '{}', '{}', 'resend', 'Kallo', 3, '2026-12-01', '2026-12-02', '2026-12-03', NULL, 1);
    INSERT INTO email_sends (campaign_id, email, locale, status) VALUES ('c1', 'a@example.test', 'en', 'queued')`);
  const campaigns = () => db.prepare('SELECT * FROM email_campaigns ORDER BY id').all();
  const before = campaigns();
  files.filter(f => f >= '0003').forEach(run);

  assert.deepEqual(campaigns(), before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM email_sends').get()!.n, 1);
  assert.equal(db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'email_campaigns_updated'`).get()!.n, 1);
  db.exec(`UPDATE email_campaigns SET provider = 'ses' WHERE id = 'c1'`);
  assert.throws(() => db.exec(`UPDATE email_campaigns SET provider = 'pigeon' WHERE id = 'c1'`), /CHECK constraint failed/);
});
