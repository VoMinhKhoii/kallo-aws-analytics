import test from 'node:test';
import assert from 'node:assert/strict';
import { activationPreview } from '../../../scripts/activation-preview.mts';

for (const locale of ['vi', 'en'] as const) {
  test(`the ${locale} activation preview keeps the number, CTA and inline logo together`, () => {
    const { subject, html, text, attachments } = activationPreview(locale, 'Mai & Co', 537, 'flat', 'outside');
    assert.match(subject, / 537 /);
    assert.equal(attachments.length, 2);
    for (const logo of attachments) {
      assert.ok(html.includes(`src="cid:${logo.content_id}"`));
      assert.ok(logo.content.startsWith('iVBOR'));
    }
    const [header, card] = html.split('<td class="copy"');
    assert.match(header, /class="header" align="left" style="padding:16px 44px 24px"/);
    assert.match(header, /\.header\{padding-left:20px!important/);
    assert.doesNotMatch(header, /margin:0 auto/);
    assert.match(header, /class="k-logo-light"/);
    assert.match(header, /class="k-logo-dark" src="cid:kallo-white"/);
    assert.match(header, /u \+ \.kallo-mail \.k-logo-dark\{[^}]*mix-blend-mode:difference/);
    assert.doesNotMatch(header, /\.k-logo-(?:light|dark)\{[^}]*background|filter:invert|light only/);
    assert.match(header, /<\/td><\/tr>\s*<tr>$/);
    assert.doesNotMatch(card, /<img|<h1/);
    assert.ok(text.startsWith(locale === 'vi' ? 'Chào Mai & Co,' : 'Hi Mai & Co,'));
    const signature = locale === 'vi' ? 'Thân mến,\nĐội ngũ Kallo' : 'Warmly,\nThe Kallo team';
    assert.ok(text.includes(signature));
    assert.ok(card.includes(signature.replace('\n', '<br>')));
    assert.doesNotMatch(header, /alt="Kallo"/);
    assert.doesNotMatch(header, /u \+ \.kallo-mail \.copy\{background-color:/);
    assert.match(header, /class="message"/);
    assert.doesNotMatch(header, /\.message\{|<table[^>]+(?:background|border-radius)/);
    assert.match(header, /name="color-scheme" content="light dark"/);
    assert.match(header, /@media \(prefers-color-scheme:dark\)\{[\s\S]*?\.copy\{background-color:#2c2416!important/);
    assert.match(card, /^[^>]*background-color:#f0eae0;[^>]*color:#141413"/);
    assert.match(html, /max-width:740px/);
    assert.match(html, /class="number"[^>]*color:inherit">537</);
    const numberBlock = html.match(/<p [^>]*>[^<]*<br>\s*<span class="number"[^>]*>537<\/span><\/p>/)?.[0];
    assert.ok(numberBlock);
    assert.doesNotMatch(numberBlock, /background|border/);
    assert.match(html, /class="cta" style="background-color:#141413;border-radius:12px"/);
    assert.match(text, locale === 'vi' ? /5 con số trúng thưởng/ : /5 winning numbers/);
    assert.match(card, /<ol [^>]*><li [^>]*>[^<]+<\/li><li [^>]*>[^<]+<\/li><\/ol>/);
    assert.match(text, locale === 'vi' ? /1\. Tìm bài đăng quay số[^\n]+\n2\. Xem kết quả/ : /1\. Find our giveaway post[^\n]+\n2\. Check our next post/);
    assert.match(card, locale === 'vi' ? /<strong>7 ngày dùng thử Kallo Premium miễn phí<\/strong>/ : /<strong>7-day free trial of Kallo Premium<\/strong>/);
    const loggingUrl = `https://kallo.fit/${locale}/logging`;
    assert.ok(html.includes(`href="${loggingUrl}"`));
    for (const part of [text, html]) {
      assert.equal(part.split('537').length, 2);
      assert.doesNotMatch(part, /#537|without the guesswork|không còn phải đoán/i);
      assert.doesNotMatch(part, /apps\.apple\.com/);
      assert.ok(part.includes(loggingUrl));
      assert.ok(part.includes(locale === 'vi' ? 'Ghi lại bữa ăn đầu tiên' : 'Log your first meal'));
    }
    if (locale === 'en') {
      assert.match(card, /<p style="margin:0 0 16px">Hi Mai &amp; Co,<\/p>/);
      assert.equal(text.match(/Mai & Co/g)?.length, 1);
      assert.doesNotMatch(html, /Welcome to Kallo|👋/);
    } else {
      assert.match(card, /<p style="margin:0 0 16px">Chào Mai &amp; Co,<\/p>/);
    }
  });
}

test('an absent display name or a relay address never becomes a salutation', () => {
  for (const name of [undefined, null, '  ', 'random@privaterelay.appleid.com']) {
    const { subject, html, text } = activationPreview('en', name, 88);
    assert.match(subject, /Thanks for joining us! 🎉 Your lucky number is 88/);
    assert.match(html, />Hi,<\/p>/);
    assert.match(text, /Hi,\n\nThank you/);
    assert.doesNotMatch(subject + html + text, /privaterelay|undefined|null/);
  }
});

test('Aurora and Dark change only dark-mode styles and keep the light version intact', () => {
  for (const locale of ['en', 'vi'] as const) {
    const flat = activationPreview(locale, null, 88);
    const aurora = activationPreview(locale, null, 88, 'aurora');
    const dark = activationPreview(locale, null, 88, 'dark');
    assert.match(aurora.html, /\.copy\{background-color:#2c272d!important;color:#f4f0ec/);
    assert.match(aurora.html, /background-color:#ffd2b0!important;background-image:linear-gradient\(to bottom right,#ffd2b0,#dcc4ff\)/);
    assert.match(dark.html, /\.copy\{background-color:#3d352b!important;color:#f2f1ec/);
    assert.match(dark.html, /\.cta\{background-color:#524636!important/);
    assert.doesNotMatch(dark.html, /gradient/);
    for (const version of [flat, aurora, dark]) {
      assert.equal(version.html.split('</head>')[1], flat.html.split('</head>')[1]);
      assert.equal(version.text, flat.text);
      const [body, footer] = version.html.split('<td class="note"');
      assert.doesNotMatch(body, /Mỗi tài khoản chỉ có một số|Each account has one lucky number|Keep this email|lưu email này/i);
      assert.doesNotMatch(footer, /lucky number|số may mắn|giveaway/i);
      assert.match(footer, /href="mailto:support@kallo\.fit"[^>]*>support@kallo\.fit<\/a>/);
      assert.match(version.text, locale === 'vi' ? /vui lòng liên hệ support@kallo\.fit/ : /For support or feedback, email support@kallo\.fit/);
      assert.doesNotMatch(version.text, /mailto:|reply to this email|trả lời email này/);
    }
  }
});

test('fixed panels use the inbox theme for the logo and start notification text with the greeting', () => {
  for (const locale of ['en', 'vi'] as const) {
    const adaptive = activationPreview(locale, null, 88);
    for (const fixed of ['flat', 'aurora', 'light'] as const) {
      const { subject, html, text, attachments } = activationPreview(locale, null, 88, { fixed }, 'outside');
      assert.equal(subject, adaptive.subject);
      assert.equal(text, adaptive.text);
      assert.doesNotMatch(subject + html + text, /\[test|team test|\.pdf|light only/i);
      assert.match(html, /<meta name="color-scheme" content="light dark">/);
      assert.match(html, /@media \(prefers-color-scheme:dark\)\{\s*\.k-logo-light\{display:none!important\}\s*\.k-logo-dark\{display:block!important/);
      const header = html.split('<body')[1].split('<td class="copy"')[0];
      assert.doesNotMatch(header, /background|border-radius|filter:|alt="Kallo"/);
      assert.equal(header.match(/<img/g)?.length, 2);
      for (const logo of attachments) assert.ok(header.includes('src="cid:' + logo.content_id + '" alt=""'));
      assert.ok(text.startsWith(locale === 'vi' ? 'Chào bạn,' : 'Hi,'));
      assert.match(html, fixed === 'light' ? /class="cta"[^>]*background-color:#141413[^>]*>\s*<a [^>]*color:#ffffff/ :
        fixed === 'flat' ? /class="cta"[^>]*background-color:#fefbf6[^>]*>\s*<a [^>]*color:#2c2416/ :
          /class="cta"[^>]*background-color:#ffd2b0[^>]*>\s*<a [^>]*color:#141413/);
      assert.ok(html.includes('href="https://kallo.fit/' + locale + '/logging"'));
      assert.ok(html.includes('href="mailto:support@kallo.fit"'));
      assert.match(html, fixed === 'light' ? /background-color:#f0eae0/ : fixed === 'flat' ? /background-color:#2c2416/ : /background-color:#2c272d/);
      assert.equal(html.includes('linear-gradient'), fixed === 'aurora');
    }
  }
});


test('89 uses lining digits and the outer area stays transparent in both languages', () => {
  for (const locale of ['en', 'vi'] as const) {
    const { html, text } = activationPreview(locale, null, 89);
    assert.match(html, /class="number"[^>]*font-family:Lora,Baskerville,'Times New Roman',Times,serif;font-variant-numeric:lining-nums tabular-nums[^>]*>89<\/span>/);
    assert.match(text, /\b89\b/);
    const top = html.split('<body class="kallo-mail"')[1].split('<td class="copy"')[0];
    assert.doesNotMatch(top, /background|bgcolor/);
    assert.match(html, /@media \(prefers-color-scheme:dark\)[^@]*\.k-logo-dark\{display:block!important[^@]*\.copy\{background-color:#2c2416/);
    assert.match(html, /class="copy"[^>]*background-color:#f0eae0/);
  }
});

test('default placement keeps the logo in the card, above the greeting, with no extra preview text', () => {
  for (const locale of ['en', 'vi'] as const) {
    for (const mode of ['flat', { fixed: 'light' }, { fixed: 'flat' }, { fixed: 'aurora' }] as const) {
      const outside = activationPreview(locale, null, 89, mode, 'outside');
      const inside = activationPreview(locale, null, 89, mode);
      assert.equal(inside.text, outside.text);
      assert.equal(inside.subject, outside.subject);
      const [top, card] = inside.html.split('<td class="copy"');
      assert.doesNotMatch(top, /<img|<td class="header"/);
      assert.match(top, /@font-face\{font-family:Lora;.*fonts\.gstatic\.com\/s\/lora/);
      assert.match(card, /<img[^>]*alt=""[^>]*>.*<\/div><p[^>]*>(Hi,|Chào bạn,)/);
      for (const logo of inside.attachments) assert.ok(card.includes('cid:' + logo.content_id));
      if (typeof mode !== 'string' && mode.fixed !== 'light') {
        assert.match(card, /src="cid:kallo-white"[^>]+display:block/);
        assert.doesNotMatch(card, /cid:kallo-ink/);
      }
    }
  }
});
