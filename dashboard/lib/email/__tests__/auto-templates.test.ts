import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { AppDb } from '../../admin/db/client';
import { fill, filled, overrideProblem, parseVariables, sampleValues, type AutoContent, type AutoVariable } from '../auto-check';
import { AUTO_TABLE_MISSING, autoTableExists, explainAutoError, getAutoTemplate, listAutoTemplates, resetOverride, saveOverride, sendAutoTest, setOverrideEnabled } from '../auto-templates';
import { EmailError } from '../input';

const vars: AutoVariable[] = [{ name: 'code', required: true, description: 'The 6-digit sign-in code' }, { name: 'name', required: false, description: 'Display name' }];
const defaults: AutoContent = { subject: 'Your Kallo code', html: '<!doctype html><p>Your code is {{code}}</p>', text: 'Your code is {{code}}' };

test('an override must carry every required placeholder where Kallo’s default has it, and only known ones', () => {
  assert.equal(overrideProblem(defaults, vars, defaults), null);
  assert.equal(overrideProblem({ ...defaults, subject: 'Hi {{name}}' }, vars, defaults), null);
  assert.match(overrideProblem({ ...defaults, text: 'Open the app' }, vars, defaults)!, /\{\{code\}\} is required in the plain text/);
  assert.match(overrideProblem({ ...defaults, html: '<p>Hi</p>', text: 'Hi' }, vars, defaults)!, /required in the HTML and the plain text/);
  assert.match(overrideProblem({ ...defaults, html: '<p>{{ code }} {{nmae}}</p>' }, vars, defaults)!, /Unknown placeholder: \{\{nmae\}\}/);
  assert.equal(overrideProblem({ ...defaults, subject: ' ' }, vars, defaults), 'Add a subject.');
  assert.equal(overrideProblem({ ...defaults, text: '' }, vars, defaults), 'Add the plain-text version.');
  const linkOnlyInHtml: AutoContent = { subject: 'Confirm', html: '<a href="{{url}}">Confirm</a>', text: 'Open the app to confirm.' };
  const url: AutoVariable[] = [{ name: 'url', required: true, description: '' }];
  assert.equal(overrideProblem(linkOnlyInHtml, url, linkOnlyInHtml), null, 'an unchanged copy of the default is always allowed');
  assert.match(overrideProblem({ ...linkOnlyInHtml, html: '<p>Confirm</p>' }, url, linkOnlyInHtml)!, /\{\{url\}\} is required in the HTML/);
});

test('a required placeholder that only sits in an HTML comment does not count', () => {
  const variables = [{ name: 'code', required: true, description: '' }];
  const email = { subject: 'Your code', html: '<h1>{{code}}</h1>', text: '{{code}}' };
  assert.equal(overrideProblem(email, variables, email), null);
  assert.match(overrideProblem({ ...email, html: '<p>Hi</p><!-- <h1>{{code}}</h1> -->' }, variables, email)!, /required in the HTML/);
  assert.match(overrideProblem({ ...email, html: '<p>Hi</p><!-- <h1>{{code}}</h1>' }, variables, email)!, /required in the HTML/);
});

test('placeholders fill with sample values, HTML-escaped in HTML only', () => {
  const values: Record<string, string> = { ...sampleValues(vars), name: 'Mai <b>&</b>' };
  assert.equal(values.code, '483920');
  assert.equal(fill('<p>{{name}} {{code}} {{other}}</p>', values, true), '<p>Mai &lt;b&gt;&amp;&lt;/b&gt; 483920 {{other}}</p>');
  assert.deepEqual(filled({ subject: '{{name}}', html: '{{name}}', text: '{{name}}' }, values), { subject: 'Mai <b>&</b>', html: 'Mai &lt;b&gt;&amp;&lt;/b&gt;', text: 'Mai <b>&</b>' });
  assert.deepEqual(sampleValues([{ name: 'confirm_url', required: true, description: '' }, { name: 'lucky_number', required: true, description: '' }, { name: 'bonus_days', required: false, description: '' }, { name: 'mystery', required: false, description: '', example: 'X' }, { name: 'thing', required: false, description: '' }]),
    { confirm_url: 'https://kallo.fit/example', lucky_number: '42', bonus_days: '7', mystery: 'X', thing: '[thing]' });
  assert.deepEqual(parseVariables('[{"name":"code","required":true,"description":"d"},{"name":"bad name"},null,7]'), [{ name: 'code', required: true, description: 'd' }]);
});

function rowsShape(db: ReturnType<typeof drizzle>): AppDb {
  return new Proxy(db, { get(t, k) { if (k === 'execute') return async (...a: unknown[]) => (await (t.execute as Function).apply(t, a)).rows; const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v; } }) as unknown as AppDb;
}

async function fixture(withTable = true) {
  const pg = new PGlite();
  if (withTable) await pg.exec(`
    CREATE TABLE public.email_templates (
      key text, locale text CHECK (locale IN ('en','vi')), PRIMARY KEY (key, locale),
      description text NOT NULL, variables jsonb NOT NULL,
      default_subject text NOT NULL, default_html text NOT NULL, default_text text NOT NULL,
      defaults_synced_at timestamptz NOT NULL DEFAULT now(),
      override_enabled boolean NOT NULL DEFAULT false,
      override_subject text, override_html text, override_text text,
      override_updated_at timestamptz, override_updated_by_email text
    );
    INSERT INTO public.email_templates (key, locale, description, variables, default_subject, default_html, default_text) VALUES
      ('auth_otp_signin', 'en', 'Sign-in code', '[{"name":"code","required":true,"description":"The 6-digit sign-in code"}]', 'Your Kallo code', '<p>{{code}}</p>', 'Code: {{code}}'),
      ('auth_otp_signin', 'vi', 'Mã đăng nhập', '[{"name":"code","required":true,"description":"The 6-digit sign-in code"}]', 'Mã Kallo', '<p>{{code}}</p>', 'Mã: {{code}}'),
      ('launch_prize', 'en', 'Prize email', '[]', 'You won', '<p>Prize</p>', 'Prize');
  `);
  return { pg, db: rowsShape(drizzle(pg)) };
}

test('overrides save as drafts or live, refuse a missing required placeholder, turn on only when valid, and reset to the default', async () => {
  const { db, pg } = await fixture();
  assert.equal(await autoTableExists(db), true);
  assert.deepEqual(await listAutoTemplates(db), [
    { key: 'auth_otp_signin', description: 'Sign-in code', locales: { en: { overrideEnabled: false, hasOverride: false }, vi: { overrideEnabled: false, hasOverride: false } } },
    { key: 'launch_prize', description: 'Prize email', locales: { en: { overrideEnabled: false, hasOverride: false } } },
  ]);
  const t = (await getAutoTemplate(db, 'auth_otp_signin'))!;
  assert.deepEqual(t.locales.en!.variables, [{ name: 'code', required: true, description: 'The 6-digit sign-in code' }]);
  assert.equal(t.locales.vi!.defaults.subject, 'Mã Kallo');

  await assert.rejects(saveOverride(db, 'auth_otp_signin', 'en', { subject: 'Code', html: '<p>Hi</p>', text: 'Code {{code}}' }, false, 'founder@example.test'), /\{\{code\}\} is required in the HTML/);
  await assert.rejects(setOverrideEnabled(db, 'auth_otp_signin', 'en', true, 'founder@example.test'), /no saved version/);
  await saveOverride(db, 'auth_otp_signin', 'en', { subject: 'Your code', html: '<h1>{{code}}</h1>', text: 'Use {{code}}' }, false, 'founder@example.test');
  let row = (await pg.query<Record<string, unknown>>(`SELECT override_enabled, override_subject, override_updated_by_email, override_updated_at FROM email_templates WHERE key = 'auth_otp_signin' AND locale = 'en'`)).rows[0];
  assert.deepEqual([row.override_enabled, row.override_subject, row.override_updated_by_email], [false, 'Your code', 'founder@example.test']);
  assert.ok(row.override_updated_at);
  assert.equal((await listAutoTemplates(db))[0].locales.en!.hasOverride, true);

  await setOverrideEnabled(db, 'auth_otp_signin', 'en', true, 'founder@example.test');
  assert.equal((await getAutoTemplate(db, 'auth_otp_signin'))!.locales.en!.overrideEnabled, true);
  await pg.query(`UPDATE email_templates SET override_text = 'No code' WHERE key = 'auth_otp_signin' AND locale = 'en'`);
  await setOverrideEnabled(db, 'auth_otp_signin', 'en', false, 'founder@example.test');
  await assert.rejects(setOverrideEnabled(db, 'auth_otp_signin', 'en', true, 'founder@example.test'), /required in the plain text/, 'a broken saved version cannot be turned on');

  await resetOverride(db, 'auth_otp_signin', 'en', 'founder@example.test');
  row = (await pg.query<Record<string, unknown>>(`SELECT override_enabled, override_subject, override_html, override_text FROM email_templates WHERE key = 'auth_otp_signin' AND locale = 'en'`)).rows[0];
  assert.deepEqual(row, { override_enabled: false, override_subject: null, override_html: null, override_text: null });
  assert.equal((await getAutoTemplate(db, 'auth_otp_signin'))!.locales.vi!.override, null, 'the other language is untouched');

  await assert.rejects(saveOverride(db, 'nope', 'en', defaults, false, 'x'), /no longer exists/);
  await assert.rejects(saveOverride(db, 'launch_prize', 'vi', defaults, false, 'x'), /no longer exists/);
});

test('a test send fills sample values and is marked [Test]', async () => {
  const { db } = await fixture();
  process.env.CLOUDFLARE_EMAIL_API_TOKEN = 'cf_test';
  const sent: { subject: string; html: string; text: string; to: string[] }[] = [];
  const fetcher = (async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json({ success: true, result: { message_id: 'm1' } }); }) as unknown as typeof fetch;
  const t = (await getAutoTemplate(db, 'auth_otp_signin'))!;
  const results = await sendAutoTest('cloudflare', t.locales.en!.defaults, t, 'en', ['founder@example.test'], 'https://admin.example', fetcher);
  assert.deepEqual(results, [{ to: 'founder@example.test', ok: true }]);
  assert.deepEqual([sent[0].subject, sent[0].html, sent[0].text, sent[0].to], ['[Test] Your Kallo code', '<p>483920</p>', 'Code: 483920', ['founder@example.test']]);
});

test('Vietnamese tests use the selected language’s offer and greeting', async () => {
  const { db, pg } = await fixture();
  await pg.exec(`
    INSERT INTO public.email_templates (key, locale, description, variables, default_subject, default_html, default_text) VALUES
      ('launch_welcome', 'en', 'Welcome', '[{"name":"greeting"},{"name":"offer_benefit","example":"7-day trial"}]', 'Welcome', '<p>{{greeting}} {{offer_benefit}}</p>', '{{greeting}} {{offer_benefit}}'),
      ('launch_welcome', 'vi', 'Chào mừng', '[{"name":"greeting"},{"name":"offer_benefit","example":"7 ngày dùng thử"}]', 'Chào mừng', '<p>{{greeting}} {{offer_benefit}}</p>', '{{greeting}} {{offer_benefit}}');
  `);
  const template = (await getAutoTemplate(db, 'launch_welcome'))!;
  process.env.CLOUDFLARE_EMAIL_API_TOKEN = 'cf_test';
  const sent: string[] = [];
  const fetcher = (async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)).text);
    return Response.json({ success: true, result: { message_id: 'm1' } });
  }) as unknown as typeof fetch;
  for (const lang of ['vi', 'en'] as const) {
    await sendAutoTest('cloudflare', template.locales[lang]!.defaults, template, lang, ['founder@example.test'], 'https://admin.example', fetcher);
  }
  assert.deepEqual(sent, ['Chào Mai, 7 ngày dùng thử', 'Hi Mai, 7-day trial']);
});

test('without the table the list says Kallo has not created it, and a write says the same', async () => {
  const { db } = await fixture(false);
  assert.equal(await autoTableExists(db), false);
  await assert.rejects(getAutoTemplate(db, 'auth_otp_signin').catch(explainAutoError), (e: unknown) => e instanceof EmailError && e.message === AUTO_TABLE_MISSING);
  assert.throws(() => explainAutoError(new Error('boom')), /boom/);
});
