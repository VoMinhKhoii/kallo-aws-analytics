import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, pickLocale, renderEmail, unknownTags, type CampaignContent } from '../render';
import { buttonSnippet, TEMPLATES } from '../snippets';
import { createLinkToken, verifyLinkToken } from '../link-token';

const content = (en: Partial<CampaignContent['en']>, vi: Partial<CampaignContent['vi']> = {}): CampaignContent => ({
  en: { subject: 'Hi {{name}}', preheader: 'Preview for {{name}}', html: '<p>Hello {{name}}, your address is {{email}}.</p>', ...en },
  vi: { subject: '', preheader: '', html: '', ...vi },
});
const url = 'https://admin.example/api/email/unsubscribe?t=abc';

test('merge tags fill in, HTML-escape in the body, and fall back per language', () => {
  const out = renderEmail(content({}), { email: 'a@b.test', name: '<Mai>', locale: 'en' }, url, '');
  assert.equal(out.subject, 'Hi <Mai>');
  assert.match(out.html, /Hello &lt;Mai&gt;, your address is a@b\.test\./);
  assert.doesNotMatch(out.html, /<Mai>/);
  const nameless = renderEmail(content({ html: '<p>Hi {{name|friend}} / {{ name }}</p>' }), { email: 'a@b.test', name: '  ', locale: 'en' }, url, '');
  assert.match(nameless.html, /Hi friend \/ there/);
});

test('a language with no subject or body falls back to English', () => {
  const c = content({}, { subject: 'Chào {{name}}', html: '' });
  assert.equal(pickLocale(c, 'vi'), 'en');
  const vi = content({}, { subject: 'Chào {{name}}', html: '<p>Xin chào</p>' });
  const out = renderEmail(vi, { email: 'a@b.test', name: null, locale: 'vi' }, url, '');
  assert.equal(out.locale, 'vi');
  assert.equal(out.subject, 'Chào bạn');
  assert.match(out.html, /lang="vi"/);
  assert.match(out.html, /Hủy đăng ký/);
});

test('every email carries the logo, the preheader, who it was sent to, and a working unsubscribe link in both parts', () => {
  const out = renderEmail(content({}), { email: 'a@b.test', name: 'Mai', locale: 'en' }, url, 'https://admin.example');
  assert.ok(out.html.includes('src="https://admin.example/email/kallo-wordmark-ink.png"'));
  assert.match(out.html, /sent to <span[^>]*>a@b\.test<\/span>/);
  assert.match(out.text, /sent to a@b\.test/);
  assert.match(out.html, /Preview for Mai/);
  // Enough invisible filler that phone notifications stop at the preview line
  // instead of running on into alt text (seen on iOS Gmail with 40 units).
  assert.ok((out.html.match(/&#8199;/g) ?? []).length >= 400);
  const header = out.html.split('<body')[1].split('<td class="copy"')[0];
  assert.doesNotMatch(header, /background|border-radius|alt="Kallo"/);
  assert.doesNotMatch(header, /<img/);
  assert.match(out.html, /<td class="copy"[^>]*background-color:#f0eae0[^>]*>[\s\S]*kallo-wordmark-white\.png/);
  assert.match(out.html, /name="color-scheme" content="light dark"/);
  assert.ok(out.html.includes(`href="${url}"`));
  assert.ok(out.text.includes(`Unsubscribe: ${url}`));
});

test('sections share one card without alternating backgrounds', () => {
  const out = renderEmail(content({ html: '<p>One</p><!-- section --><p>Two</p><!-- section --><p>Three</p>' }), { email: 'a@b.test', name: null, locale: 'en' }, url, '');
  assert.equal(out.html.match(/class="copy"/g)?.length, 1);
  assert.match(out.html, /One[\s\S]*padding-top:24px[\s\S]*Two[\s\S]*Three/);
  assert.doesNotMatch(out.text, /section/);
});

test('localized greetings use only display names, including previously saved Hi templates', () => {
  const c = content({ html: '<p>{{greeting}}</p><p>Hi {{ name }},</p>' }, { subject: 'Chào {{name}}', html: '<p>{{greeting}}</p>' });
  for (const name of [null, '   ', 'a@privaterelay.appleid.com']) {
    const recipient = { name, email: 'test@example.com' };
    const en = renderEmail(c, { ...recipient, locale: 'en' }, url, '');
    assert.equal(en.subject, 'Hi');
    assert.match(en.text, /^Hi,\n\nHi,/);
    const vi = renderEmail(c, { ...recipient, locale: 'vi' }, url, '');
    assert.match(vi.text, /^Chào bạn,/);
    assert.doesNotMatch(en.html + vi.html, /privaterelay|Hi there|Hi ,/);
  }
  const named = renderEmail(c, { name: '  Minh   & Khôi ', email: 'a@b.test', locale: 'vi' }, url, '');
  assert.match(named.html, /Chào Minh &amp; Khôi,/);
});

test('unknown merge tags are reported, known ones are not', () => {
  assert.deepEqual(unknownTags(content({ html: '{{nmae}} {{name}} {{ unsubscribe_url }} {{email|x}}' })), ['{{nmae}}']);
  assert.deepEqual(unknownTags(content({ html: '{{Name}} {{firstName}} {{name2}}' })), ['{{Name}}', '{{firstName}}', '{{name2}}'], 'capitals and digits are caught too');
});

test('the plain-text part keeps links, lists and paragraphs readable', () => {
  const text = htmlToText('<h1>Title</h1><p>Read <a href="https://kallo.fit/x">the post</a> &amp; more&nbsp;here.</p><ul><li>One</li><li>Two</li></ul><a href="https://kallo.fit">https://kallo.fit</a><style>p{}</style>');
  assert.equal(text, 'Title\n\nRead the post (https://kallo.fit/x) & more here.\n\n- One\n- Two\n\nhttps://kallo.fit');
});

test('campaign text keeps nested bullets and numbering independent of the parent list', () => {
  const html = '<ol><li>First<ul><li>Note</li></ul></li><li>Second<ol><li>Inner</li><li>Next</li></ol></li><li>Third</li></ol><ol><li>Restart</li></ol>';
  const out = renderEmail(content({ html }), { email: 'a@b.test', name: null, locale: 'en' }, url, '');
  assert.deepEqual(out.text.split('\n').filter(Boolean).slice(0, 7), [
    '1. First', '- Note', '2. Second', '1. Inner', '2. Next', '3. Third', '1. Restart',
  ]);
  assert.ok(out.html.includes(html));
});

test('starter templates render with no unknown tags in both languages', () => {
  for (const t of TEMPLATES) {
    assert.deepEqual(unknownTags(t.content), [], t.id);
    if (t.id !== 'blank') assert.equal(renderEmail(t.content, { email: 'a@b.test', name: 'Mai', locale: 'vi' }, url, '').locale, 'vi');
  }
});

test('unsubscribe tokens round-trip and reject tampering or a missing secret', () => {
  const saved = process.env.EMAIL_LINK_SECRET;
  process.env.EMAIL_LINK_SECRET = 'x'.repeat(40);
  try {
    const token = createLinkToken({ email: 'Mai@Example.test', locale: 'vi', campaignId: 'c1' });
    assert.deepEqual(verifyLinkToken(token), { email: 'mai@example.test', locale: 'vi', campaignId: 'c1' });
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ e: 'other@example.test', l: 'en', c: null })).toString('base64url');
    assert.equal(verifyLinkToken(`${forged}.${signature}`), null);
    assert.equal(verifyLinkToken(`${payload}.${signature}x`), null);
    assert.equal(verifyLinkToken(null), null);
    process.env.EMAIL_LINK_SECRET = 'y'.repeat(40);
    assert.equal(verifyLinkToken(token), null);
    delete process.env.EMAIL_LINK_SECRET;
    assert.equal(verifyLinkToken(token), null);
    assert.throws(() => createLinkToken({ email: 'a@b.test', locale: 'en', campaignId: null }), /EMAIL_LINK_SECRET/);
  } finally { if (saved === undefined) delete process.env.EMAIL_LINK_SECRET; else process.env.EMAIL_LINK_SECRET = saved; }
});

test('an entity past the last Unicode code point is left as written instead of crashing', () => {
  assert.equal(htmlToText('<p>A &#99999999; B &#x110000; C &#8217;</p>'), 'A &#99999999; B &#x110000; C ’');
});

test('tag and entity names that match Object.prototype are left alone instead of crashing', () => {
  const out = renderEmail(content({ subject: 'x {{constructor}}', html: '<p>{{toString}} &constructor;</p>' }), { email: 'a@b.test', name: 'Mai', locale: 'en' }, url, '');
  assert.equal(out.subject, 'x {{constructor}}');
  assert.match(out.html, /\{\{toString\}\} &constructor;/);
  assert.match(out.text, /\{\{toString\}\} &constructor;/);
  assert.deepEqual(unknownTags(content({ html: '{{constructor}}' })), ['{{constructor}}']);
});

test('translation refuses an empty or cut-off answer instead of returning partial HTML', async () => {
  const { translateContent } = await import('../translate');
  const source = { subject: 'Hi', preheader: '', html: '<p>Hello</p>' };
  const empty = { run: async () => ({ response: '' }) } as unknown as Parameters<typeof translateContent>[3];
  await assert.rejects(translateContent(source, 'en', 'vi', empty), /came back empty/);
  const cut = { run: async (_m: string, input: { max_tokens: number }) => ({ response: '<p>Xin', usage: { completion_tokens: input.max_tokens } }) } as unknown as Parameters<typeof translateContent>[3];
  await assert.rejects(translateContent(source, 'en', 'vi', cut), /cut off/);
  const huge = { ...source, html: '<p>' + 'word '.repeat(12000) + '</p>' };
  await assert.rejects(translateContent(huge, 'en', 'vi', empty), /too long to translate/, 'refused before calling the model');
  const windowFull = { run: async () => ({ response: '<p>Xin', usage: { prompt_tokens: 23800, completion_tokens: 190 } }) } as unknown as Parameters<typeof translateContent>[3];
  await assert.rejects(translateContent(source, 'en', 'vi', windowFull), /cut off/, 'hitting the 24k window counts as cut off');
  const failing = { run: async () => { throw new Error('5021: context window exceeded'); } } as unknown as Parameters<typeof translateContent>[3];
  await assert.rejects(translateContent(source, 'en', 'vi', failing), /could not translate/);
  const ok = { run: async () => ({ response: '<p>Xin chào</p>', usage: { completion_tokens: 5 } }) } as unknown as Parameters<typeof translateContent>[3];
  assert.equal((await translateContent(source, 'en', 'vi', ok)).html, '<p>Xin chào</p>');
});

test('both campaign languages retain opt-out information without the retired tagline', () => {
  for (const locale of ['vi', 'en'] as const) {
    const out = renderEmail(content({}, { subject: 'Chào', html: '<p>Xin chào</p>' }), { email: 'a@b.test', name: null, locale }, url, '');
    for (const part of [out.html, out.text]) {
      assert.doesNotMatch(part, /without the guesswork|không còn phải đoán/i);
      assert.ok(part.includes(url));
      assert.ok(part.includes(locale === 'vi' ? 'Hủy đăng ký' : 'Unsubscribe'));
    }
  }
});

test('starter campaigns include one localized support line in HTML and plain text', () => {
  for (const template of TEMPLATES) {
    if (template.id === 'blank') continue;
    for (const locale of ['en', 'vi'] as const) {
      const out = renderEmail(template.content, { email: 'a@b.test', name: null, locale }, url, '');
      assert.match(out.html, /href="mailto:support@kallo\.fit"[^>]*>support@kallo\.fit<\/a>/);
      assert.ok(out.text.includes('support@kallo.fit.'));
      for (const part of [out.html, out.text]) {
        const support = locale === 'vi' ? /Để được hỗ trợ hoặc gửi góp ý/g : /For support or feedback, email/g;
        assert.equal(part.match(support)?.length, 1, template.id);
        assert.doesNotMatch(part, /Questions\? Just reply to this email|Có câu hỏi\? Chỉ cần trả lời email này/);
        assert.ok(part.includes(url));
      }
    }
  }
});

test('the weekly draw uses lining figures in both languages', () => {
  const draw = TEMPLATES.find(t => t.id === 'lucky-number')!;
  for (const locale of ['en', 'vi'] as const) {
    const html = draw.content[locale].html.replace(/\[[1-5]\]/g, '89');
    assert.match(html, /font-family:Lora,Baskerville,[^>]*font-variant-numeric:lining-nums tabular-nums[^>]*>89 89 89 89 89<\/p>/);
  }
});

test('button snippets open the matching localized app page, and only the store button goes to Apple', () => {
  const buttons = {
    'first-meal': { route: 'logging', en: 'Log your first meal', vi: 'Ghi lại bữa ăn đầu tiên' },
    'log-meal': { route: 'logging', en: 'Log a meal now', vi: 'Ghi bữa ăn ngay' },
    circle: { route: 'circle', en: 'Open your Circle', vi: 'Mở Vòng kết nối' },
    invite: { route: 'circle', en: 'Send invites now', vi: 'Gửi lời mời ngay' },
    open: { route: 'dashboard', en: 'Open Kallo', vi: 'Mở Kallo' },
    activate: { route: 'dashboard', en: 'Activate your account', vi: 'Kích hoạt tài khoản' },
  };
  for (const locale of ['en', 'vi'] as const) {
    for (const [id, { route, ...labels }] of Object.entries(buttons)) {
      const html = buttonSnippet(id, locale);
      assert.ok(html.includes(`href="https://kallo.fit/${locale}/${route}"`), `${id} ${locale}`);
      assert.ok(html.includes(`>${labels[locale]}</a>`), `${id} ${locale} label`);
    }
    assert.ok(buttonSnippet('app-store', locale).includes('href="https://apps.apple.com/app/id6775761392"'));
  }
  for (const t of TEMPLATES) {
    for (const locale of ['en', 'vi'] as const) {
      assert.doesNotMatch(t.content[locale].html, /apps\.apple\.com|play\.google/, `${t.id} ${locale}`);
    }
  }
});

test('waitlist launch instructions describe the web option alongside the iPhone download', () => {
  const { content } = TEMPLATES.find(t => t.id === 'waitlist-out')!;
  for (const locale of ['en', 'vi'] as const) {
    const { html } = content[locale];
    const out = renderEmail(content, { email: 'mai@example.com', name: null, locale }, url, '');
    assert.match(out.text, locale === 'en' ? /30 free days.*[\s\S]*5 winning numbers/ : /30 ngày[\s\S]*5 con số/);
    assert.match(out.html, /class="cta" style="background-color:#141413;border-radius:12px"/);
    assert.doesNotMatch(out.text, /\[|\{\{/);
    assert.match(html, locale === 'en' ? /browser.*iPhone/ : /trình duyệt.*iPhone/);
    assert.ok(html.includes(`href="https://kallo.fit/${locale}/dashboard"`));
  }
});
