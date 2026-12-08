import { EMAIL_COLORS as C, FONT_SANS, FONT_SERIF, SECTION_BREAK, SITE_URL } from './brand';
import type { CampaignContent } from './render';
import type { AudienceInput } from './input';
import type { Locale } from './brand';
import { presetAudience } from './sql-presets';

// Building blocks the editor inserts at the cursor. Inline styles and tables
// only: that is what Gmail, Apple Mail and Outlook all render the same way.
// Body text is serif; buttons and numbers are sans.

const p = `margin:0 0 16px;font-family:${FONT_SERIF};font-size:17px;line-height:26px;color:${C.text}`;
const strong = `font-weight:700;color:${C.ink}`;
// k-* classes let the layout's dark mode recolour these parts.
const ink = 'class="k-ink" ';

/** One row of a list of changes: a numbered dot, a bold title, a line or two. */
const point = (n: string, title: string, text: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr>
  <td width="52" valign="top" style="width:52px;padding-top:2px"><div class="k-dot" style="width:32px;height:32px;border-radius:16px;background:${C.accentWash};font-family:${FONT_SANS};font-size:14px;font-weight:600;line-height:32px;text-align:center;color:${C.umber}">${n}</div></td>
  <td valign="top"><p ${ink}style="margin:0 0 4px;font-family:${FONT_SERIF};font-size:18px;line-height:26px;${strong}">${title}</p><p style="margin:0;font-family:${FONT_SERIF};font-size:16px;line-height:24px;color:${C.text}">${text}</p></td>
</tr></table>`;

/** A white card for the second band, like a feature with a "Learn more" link. */
const card = (lead: string, text: string, link: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="k-card" style="margin:0 0 16px;background:${C.page};border-radius:12px"><tr><td style="padding:24px">
  <p style="margin:0 0 8px;font-family:${FONT_SERIF};font-size:16px;line-height:24px;color:${C.text}"><span ${ink}style="${strong}">${lead}</span> ${text}</p>
  <a href="${SITE_URL}" style="font-family:${FONT_SERIF};font-size:16px;line-height:24px;color:${C.ink};text-decoration:underline">${link}</a>
</td></tr></table>`;

/** A tinted box for the one thing to remember: an offer, a date, a number. */
const callout = (big: string, text: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="k-callout" style="margin:8px 0 24px;background:${C.accentWash};border-radius:12px"><tr><td style="padding:24px 28px">
  <p ${ink}style="margin:0 0 4px;font-family:${FONT_SERIF};font-size:30px;line-height:36px;color:${C.ink}">${big}</p>
  <p style="margin:0;font-family:${FONT_SERIF};font-size:16px;line-height:24px;color:${C.text}">${text}</p>
</td></tr></table>`;

const button = (label: string, url = SITE_URL) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0"><tr><td class="k-btn" style="border-radius:10px;background:${C.button}"><a href="${url}" style="display:inline-block;padding:15px 24px;font-family:${FONT_SANS};font-size:16px;font-weight:500;line-height:20px;color:${C.buttonText};text-decoration:none;border-radius:10px">${label}</a></td></tr></table>`;

export const SNIPPETS: { label: string; html: string }[] = [
  { label: 'Heading', html: `<h1 style="margin:0 0 12px;font-family:${FONT_SERIF};font-weight:400;font-size:30px;line-height:36px;color:${C.ink}">Heading</h1>` },
  { label: 'Section heading', html: `<h2 style="margin:0 0 16px;font-family:${FONT_SERIF};font-weight:400;font-size:26px;line-height:32px;color:${C.ink}">Section heading</h2>` },
  { label: 'Paragraph', html: `<p style="${p}">Write something here.</p>` },
  { label: 'Numbered point', html: point('1', 'Short title', 'One or two lines on what changed and why it helps.') },
  { label: 'Callout', html: callout('The big thing', 'One line that explains it.') },
  { label: 'Card', html: card('Bold lead-in', 'finishes the sentence with what it does for them.', 'Learn more') },
  { label: 'Button', html: button('Open Kallo') },
  { label: 'New section (band)', html: SECTION_BREAK },
  { label: 'Bullet list', html: `<ul style="margin:0 0 16px;padding-left:22px;font-family:${FONT_SERIF};font-size:17px;line-height:26px;color:${C.text}">\n  <li style="margin:0 0 6px"><span ${ink}style="${strong}">First point:</span> what it means</li>\n  <li style="margin:0 0 6px"><span ${ink}style="${strong}">Second point:</span> what it means</li>\n</ul>` },
  { label: 'Link', html: `<a href="${SITE_URL}" style="color:${C.ink};text-decoration:underline">kallo.fit</a>` },
  { label: 'Image', html: `<img src="https://kallo.fit/og-image.png" width="568" alt="Describe the image" style="display:block;width:100%;max-width:568px;height:auto;margin:8px 0 24px;border:0;border-radius:10px" />` },
  { label: 'Divider', html: `<hr style="border:0;border-top:1px solid ${C.border};margin:28px 0" />` },
  { label: 'Small print', html: `<p class="k-muted" style="margin:24px 0 0;font-family:${FONT_SERIF};font-size:14px;line-height:22px;color:${C.muted}">Small print.</p>` },
];

export const APP_STORE_URL = 'https://apps.apple.com/app/id6775761392';

/** Ready-made buttons with real links, worded for the language being edited. */
export const BUTTON_SNIPPETS: { id: string; label: Record<Locale, string>; url: string }[] = [
  { id: 'app-store', label: { en: 'Get Kallo on the App Store', vi: 'Tải Kallo trên App Store' }, url: APP_STORE_URL },
  { id: 'activate', label: { en: 'Activate your account', vi: 'Kích hoạt tài khoản' }, url: APP_STORE_URL },
  { id: 'open', label: { en: 'Open Kallo', vi: 'Mở Kallo' }, url: APP_STORE_URL },
  { id: 'log-meal', label: { en: 'Log a meal', vi: 'Ghi bữa ăn' }, url: APP_STORE_URL },
  { id: 'invite', label: { en: 'Invite friends', vi: 'Mời bạn bè' }, url: APP_STORE_URL },
  { id: 'web', label: { en: 'Use Kallo on the web', vi: 'Dùng Kallo trên web' }, url: SITE_URL },
  { id: 'feedback', label: { en: 'Reply with feedback', vi: 'Gửi góp ý' }, url: 'mailto:support@kallo.fit' },
  { id: 'pricing', label: { en: 'See pricing', vi: 'Xem bảng giá' }, url: `${SITE_URL}/pricing` },
];

export const buttonSnippet = (id: string, locale: Locale) => {
  const b = BUTTON_SNIPPETS.find(x => x.id === id)!;
  return button(b.label[locale], b.url);
};

export const TAG_SNIPPETS = [
  { label: 'First name', html: '{{name}}' },
  { label: 'Name, with fallback', html: '{{name|friend}}' },
  { label: 'Email address', html: '{{email}}' },
  { label: 'Unsubscribe link', html: '{{unsubscribe_url}}' },
];

const s = (label: string) => SNIPPETS.find(x => x.label === label)!.html;
const heading = (t: string) => s('Heading').replace('>Heading<', `>${t}<`);
const h2 = (t: string) => s('Section heading').replace('>Section heading<', `>${t}<`);
const para = (t: string) => s('Paragraph').replace('>Write something here.<', `>${t}<`);
const list = (items: [string, string][]) => `<ul style="margin:0 0 8px;padding-left:22px;font-family:${FONT_SERIF};font-size:17px;line-height:26px;color:${C.text}">\n${items.map(([lead, rest]) => `  <li style="margin:0 0 6px"><span ${ink}style="${strong}">${lead}</span> ${rest}</li>`).join('\n')}\n</ul>`;
const fine = (t: string) => s('Small print').replace('>Small print.<', `>${t}<`);

const image = (alt: string) => s('Image').replace('alt="Describe the image"', `alt="${alt}"`);
const group = (patch: Partial<Extract<AudienceInput, { kind: 'group' }>>): AudienceInput => ({ kind: 'group', plan: 'any', activity: 'any', language: 'any', ...patch });

export interface Template { id: string; label: string; description: string; audience?: AudienceInput; content: CampaignContent }

// Placeholder copy: the shape of a good campaign, with the words left to write.
// Square brackets mark what to fill in before sending.
export const TEMPLATES: Template[] = [
  {
    id: 'announcement',
    label: 'What’s new',
    description: 'Three changes in a numbered list, then a smaller story.',
    content: {
      en: {
        subject: 'What’s new in Kallo',
        preheader: 'Three changes that make logging faster.',
        html: [
          heading('What’s new in Kallo'),
          para('Hi {{name}}, here’s what changed this month:'),
          point('1', 'The first change', 'One or two lines on what it does and why it helps.'),
          point('2', 'The second change', 'Keep each point short. Link to more if people need it.'),
          point('3', 'The third change', 'Three points is plenty. Lead with the one people asked for.'),
          button('Open Kallo'),
          SECTION_BREAK,
          h2('One more thing'),
          para('A second, smaller story: a tip, a recipe, or what’s coming next.'),
          list([['Tip:', 'one useful thing to try'], ['Coming soon:', 'what you’re working on']]),
          fine('Questions? Just reply to this email.'),
        ].join('\n'),
      },
      vi: {
        subject: 'Kallo có gì mới',
        preheader: 'Ba thay đổi giúp ghi bữa ăn nhanh hơn.',
        html: [
          heading('Kallo có gì mới'),
          para('Chào {{name}}, đây là những thay đổi trong tháng này:'),
          point('1', 'Thay đổi thứ nhất', 'Một hai dòng về tính năng và vì sao nó hữu ích.'),
          point('2', 'Thay đổi thứ hai', 'Viết ngắn gọn. Thêm đường dẫn nếu cần giải thích thêm.'),
          point('3', 'Thay đổi thứ ba', 'Ba ý là đủ. Đặt điều mọi người mong nhất lên đầu.'),
          button('Mở Kallo'),
          SECTION_BREAK,
          h2('Thêm một điều nữa'),
          para('Một câu chuyện nhỏ hơn: một mẹo, một công thức, hoặc điều sắp ra mắt.'),
          list([['Mẹo:', 'một điều hữu ích nên thử'], ['Sắp ra mắt:', 'điều đội ngũ đang làm']]),
          fine('Có câu hỏi? Chỉ cần trả lời email này.'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'launch',
    label: 'Launch',
    description: 'One big feature: a picture, a headline, how it works.',
    content: {
      en: {
        subject: 'New in Kallo: [feature name]',
        preheader: '[One line on what it lets you do.]',
        html: [
          image('[What the screenshot shows]'),
          heading('[Feature name] is here'),
          para('Hi {{name}}, [say in two sentences what people can do now that they couldn’t before].'),
          button('Try it now'),
          SECTION_BREAK,
          h2('How it works'),
          point('1', '[First step]', '[What they tap or type.]'),
          point('2', '[Second step]', '[What Kallo does.]'),
          point('3', '[What they get]', '[The result, in their words.]'),
          fine('Questions? Just reply to this email.'),
        ].join('\n'),
      },
      vi: {
        subject: 'Mới trên Kallo: [tên tính năng]',
        preheader: '[Một dòng về điều nó giúp bạn làm.]',
        html: [
          image('[Ảnh chụp màn hình cho thấy gì]'),
          heading('[Tên tính năng] đã có'),
          para('Chào {{name}}, [nói trong hai câu điều bạn làm được bây giờ mà trước đây chưa làm được].'),
          button('Thử ngay'),
          SECTION_BREAK,
          h2('Cách hoạt động'),
          point('1', '[Bước đầu tiên]', '[Bạn chạm hoặc gõ gì.]'),
          point('2', '[Bước thứ hai]', '[Kallo làm gì.]'),
          point('3', '[Kết quả]', '[Điều bạn nhận được.]'),
          fine('Có câu hỏi? Chỉ cần trả lời email này.'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'tips',
    label: 'Tips',
    description: 'A short how-to: five ways to get more out of Kallo.',
    audience: group({ activity: 'active30' }),
    content: {
      en: {
        subject: 'Five ways to log meals faster',
        preheader: 'Small habits that save a minute every meal.',
        html: [
          heading('Five ways to log meals faster'),
          para('Hi {{name}}, a few habits from people who log every day:'),
          point('1', '[First tip]', '[One or two lines. Link to the feature if it has one.]'),
          point('2', '[Second tip]', '[Keep it to something they can try today.]'),
          point('3', '[Third tip]', '[A real example helps, like a dish people log often.]'),
          point('4', '[Fourth tip]', '[…]'),
          point('5', '[Fifth tip]', '[…]'),
          button('Log your next meal'),
        ].join('\n'),
      },
      vi: {
        subject: 'Năm cách ghi bữa ăn nhanh hơn',
        preheader: 'Vài thói quen nhỏ giúp tiết kiệm thời gian mỗi bữa.',
        html: [
          heading('Năm cách ghi bữa ăn nhanh hơn'),
          para('Chào {{name}}, vài thói quen từ những người ghi bữa ăn mỗi ngày:'),
          point('1', '[Mẹo thứ nhất]', '[Một hai dòng. Thêm đường dẫn tới tính năng nếu có.]'),
          point('2', '[Mẹo thứ hai]', '[Điều có thể thử ngay hôm nay.]'),
          point('3', '[Mẹo thứ ba]', '[Một ví dụ thật, như món ăn hay được ghi.]'),
          point('4', '[Mẹo thứ tư]', '[…]'),
          point('5', '[Mẹo thứ năm]', '[…]'),
          button('Ghi bữa ăn tiếp theo'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'offer',
    label: 'Offer',
    description: 'A Premium deal with the terms in plain view. Goes to free accounts.',
    audience: group({ plan: 'free' }),
    content: {
      en: {
        subject: '[Offer] on Kallo Premium, until [date]',
        preheader: '[What Premium adds, in one line.]',
        html: [
          heading('Try Premium for less'),
          para('Hi {{name}}, for a short time:'),
          callout('[Offer, e.g. a discount or free days]', 'On Kallo Premium, until [date].'),
          list([['[Premium feature]:', '[what it does for them]'], ['[Premium feature]:', '[what it does for them]'], ['[Premium feature]:', '[what it does for them]']]),
          button('Get Premium'),
          fine('[Terms: who it’s for, when it ends, how to cancel.]'),
        ].join('\n'),
      },
      vi: {
        subject: '[Ưu đãi] cho Kallo Premium, đến [ngày]',
        preheader: '[Premium thêm gì, trong một dòng.]',
        html: [
          heading('Dùng thử Premium với giá tốt hơn'),
          para('Chào {{name}}, trong thời gian ngắn:'),
          callout('[Ưu đãi, ví dụ giảm giá hoặc thêm ngày miễn phí]', 'Cho Kallo Premium, đến [ngày].'),
          list([['[Tính năng Premium]:', '[giúp bạn điều gì]'], ['[Tính năng Premium]:', '[giúp bạn điều gì]'], ['[Tính năng Premium]:', '[giúp bạn điều gì]']]),
          button('Nâng cấp Premium'),
          fine('[Điều khoản: dành cho ai, khi nào kết thúc, cách hủy.]'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'winback',
    label: 'Come back',
    description: 'A short note for people who stopped logging. Goes to inactive accounts.',
    audience: group({ activity: 'inactive30' }),
    content: {
      en: {
        subject: 'Your Kallo log is waiting, {{name|friend}}',
        preheader: 'Here’s what changed since you last logged.',
        html: [
          heading('It’s been a while, {{name}}'),
          para('Life gets busy. Your log is still here, and picking it back up takes one meal.'),
          para('A few things changed since you last logged:'),
          list([['[Change]:', '[why it makes logging easier]'], ['[Change]:', '[why it makes logging easier]']]),
          button('Log today’s lunch'),
          fine('Not for you anymore? You can unsubscribe below and we won’t email again.'),
        ].join('\n'),
      },
      vi: {
        subject: 'Nhật ký Kallo vẫn đang chờ {{name|bạn}}',
        preheader: 'Những gì đã thay đổi từ lần cuối bạn ghi.',
        html: [
          heading('Lâu rồi không gặp, {{name}}'),
          para('Cuộc sống bận rộn mà. Nhật ký của bạn vẫn ở đây, và chỉ cần một bữa ăn để bắt đầu lại.'),
          para('Vài điều đã thay đổi từ lần cuối bạn ghi:'),
          list([['[Thay đổi]:', '[vì sao việc ghi dễ hơn]'], ['[Thay đổi]:', '[vì sao việc ghi dễ hơn]']]),
          button('Ghi bữa trưa hôm nay'),
          fine('Không cần nữa? Bạn có thể hủy đăng ký bên dưới và chúng tôi sẽ không gửi nữa.'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'feedback',
    label: 'Ask for feedback',
    description: 'One question, answered by replying. Goes to active accounts.',
    audience: group({ activity: 'active30' }),
    content: {
      en: {
        subject: 'Quick question, {{name|friend}}',
        preheader: 'One reply helps us decide what to build next.',
        html: [
          para('Hi {{name}},'),
          para('We’re deciding what to build next and want to hear from people who use Kallo.'),
          callout('[Your question?]', 'Just hit reply. One line is plenty.'),
          para('We read every answer.'),
          para('— The Kallo team'),
        ].join('\n'),
      },
      vi: {
        subject: 'Một câu hỏi nhanh, {{name|bạn}}',
        preheader: 'Một câu trả lời giúp chúng tôi quyết định làm gì tiếp theo.',
        html: [
          para('Chào {{name}},'),
          para('Chúng tôi đang chọn tính năng tiếp theo và muốn nghe từ những người dùng Kallo.'),
          callout('[Câu hỏi của bạn?]', 'Chỉ cần trả lời email này. Một dòng là đủ.'),
          para('Chúng tôi đọc từng câu trả lời.'),
          para('— Đội ngũ Kallo'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'waitlist-out',
    label: 'Waitlist: Kallo is out',
    description: 'Tell the waitlist Kallo is live: sign in with the same email to activate the account, the Premium trial and the lucky number.',
    audience: presetAudience('waitlist'),
    content: {
      en: {
        subject: 'Kallo is out',
        preheader: 'Sign in with this email to get [7] days of Premium and your lucky number.',
        html: [
          heading('Kallo is out'),
          para('Hi {{name}}, thanks for waiting. Kallo is on the App Store now, and your spot is ready.'),
          callout('[7] days of Premium', 'Sign in with {{email}} and your account is activated with the trial already on it.'),
          point('1', 'Get Kallo', 'Download it from the App Store.'),
          point('2', 'Sign in with this email', 'Use {{email}}, the address you joined the waitlist with. That activates your account.'),
          point('3', 'Get your lucky number', 'It comes by email after you sign in. We draw a number every week, and the prize is 30 days of Premium.'),
          buttonSnippet('app-store', 'en'),
          fine('[When the first draw is and where you announce it.]'),
        ].join('\n'),
      },
      vi: {
        subject: 'Kallo đã ra mắt',
        preheader: 'Đăng nhập bằng email này để nhận [7] ngày Premium và con số may mắn.',
        html: [
          heading('Kallo đã ra mắt'),
          para('Chào {{name}}, cảm ơn bạn đã chờ. Kallo đã có trên App Store, và chỗ của bạn đã sẵn sàng.'),
          callout('[7] ngày Premium', 'Đăng nhập bằng {{email}} là tài khoản được kích hoạt, kèm sẵn thời gian dùng thử.'),
          point('1', 'Tải Kallo', 'Tải ứng dụng trên App Store.'),
          point('2', 'Đăng nhập bằng email này', 'Dùng {{email}}, địa chỉ bạn đã đăng ký danh sách chờ. Vậy là tài khoản được kích hoạt.'),
          point('3', 'Nhận con số may mắn', 'Con số được gửi qua email sau khi bạn đăng nhập. Mỗi tuần chúng tôi quay một số, giải thưởng là 30 ngày Premium.'),
          buttonSnippet('app-store', 'vi'),
          fine('[Khi nào quay số lần đầu và công bố ở đâu.]'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'activate',
    label: 'Activate your account',
    description: 'For accounts that never logged a meal: one meal is all it takes to start.',
    audience: presetAudience('never-logged'),
    content: {
      en: {
        subject: 'Your first meal in Kallo, {{name|friend}}',
        preheader: 'Snap or type one meal and see what is in it.',
        html: [
          heading('Log your first meal'),
          para('Hi {{name}}, your Kallo account is ready, but it has no meals yet. [One line on what they get from the first meal.]'),
          point('1', 'Open Kallo', 'Sign in with {{email}}.'),
          point('2', 'Snap or type a meal', '[A real example, like what they had for lunch.]'),
          point('3', 'See what is in it', 'Calories, protein, carbs and fat, in a few seconds.'),
          buttonSnippet('log-meal', 'en'),
          fine('Questions? Just reply to this email.'),
        ].join('\n'),
      },
      vi: {
        subject: 'Bữa ăn đầu tiên trên Kallo, {{name|bạn}}',
        preheader: 'Chụp hoặc gõ một bữa ăn và xem trong đó có gì.',
        html: [
          heading('Ghi bữa ăn đầu tiên'),
          para('Chào {{name}}, tài khoản Kallo của bạn đã sẵn sàng nhưng chưa có bữa ăn nào. [Một dòng về điều bạn nhận được từ bữa ăn đầu tiên.]'),
          point('1', 'Mở Kallo', 'Đăng nhập bằng {{email}}.'),
          point('2', 'Chụp hoặc gõ một bữa ăn', '[Một ví dụ thật, như bữa trưa hôm nay.]'),
          point('3', 'Xem trong đó có gì', 'Calo, đạm, tinh bột và chất béo, chỉ trong vài giây.'),
          buttonSnippet('log-meal', 'vi'),
          fine('Có câu hỏi? Chỉ cần trả lời email này.'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'lucky-number',
    label: 'This week’s lucky number',
    description: 'Announce the winning number and how to claim 30 days of Premium.',
    audience: presetAudience('lucky-numbers'),
    content: {
      en: {
        subject: 'This week’s lucky number is [42]',
        preheader: 'Holding it? Here is how to claim 30 days of Premium.',
        html: [
          heading('This week’s lucky number'),
          callout('[42]', 'If this is your number, you win 30 days of Premium.'),
          para('Hi {{name}}, your lucky number is in the email we sent after you signed in. If it matches, claim your prize:'),
          point('1', 'Comment the number', 'Write [42] under [our post on Threads].'),
          point('2', 'Send us a screenshot', 'DM [@kallo.fit] a screenshot of the email with your number.'),
          point('3', 'We add the Premium', '30 days, on top of any Premium you already have.'),
          fine('[Claim by date, and where the next draw is announced.]'),
        ].join('\n'),
      },
      vi: {
        subject: 'Con số may mắn tuần này là [42]',
        preheader: 'Bạn có con số này? Đây là cách nhận 30 ngày Premium.',
        html: [
          heading('Con số may mắn tuần này'),
          callout('[42]', 'Nếu đây là con số của bạn, bạn nhận được 30 ngày Premium.'),
          para('Chào {{name}}, con số may mắn của bạn nằm trong email chúng tôi gửi sau khi bạn đăng nhập. Nếu trùng, hãy nhận giải:'),
          point('1', 'Bình luận con số', 'Viết [42] dưới [bài đăng trên Threads].'),
          point('2', 'Gửi ảnh chụp màn hình', 'Nhắn tin cho [@kallo.fit] ảnh chụp email có con số của bạn.'),
          point('3', 'Chúng tôi thêm Premium', '30 ngày, cộng thêm vào Premium bạn đang có.'),
          fine('[Hạn nhận giải, và nơi công bố lần quay tiếp theo.]'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'mission-nudge',
    label: 'Mission nudge',
    description: 'Optional nudge for people with a mission still pending. Kallo already sends its own reminders, so use this only for an extra push.',
    audience: presetAudience('mission-pending'),
    content: {
      en: {
        subject: 'Your mission ends [Sunday]',
        preheader: '[A few] meals left to finish it.',
        html: [
          heading('Finish your mission'),
          para('Hi {{name}}, your launch mission is still open. [What is left, e.g. log 3 more meals by Sunday.]'),
          callout('[Prize]', '[What finishing the mission gets them.]'),
          buttonSnippet('log-meal', 'en'),
          fine('Kallo also sends you a reminder before the mission ends.'),
        ].join('\n'),
      },
      vi: {
        subject: 'Nhiệm vụ của bạn kết thúc vào [Chủ nhật]',
        preheader: 'Còn [vài] bữa ăn nữa là xong.',
        html: [
          heading('Hoàn thành nhiệm vụ'),
          para('Chào {{name}}, nhiệm vụ ra mắt của bạn vẫn đang mở. [Còn lại gì, ví dụ ghi thêm 3 bữa ăn trước Chủ nhật.]'),
          callout('[Phần thưởng]', '[Hoàn thành nhiệm vụ bạn nhận được gì.]'),
          buttonSnippet('log-meal', 'vi'),
          fine('Kallo cũng sẽ nhắc bạn trước khi nhiệm vụ kết thúc.'),
        ].join('\n'),
      },
    },
  },
  {
    id: 'note',
    label: 'Plain note',
    description: 'A personal letter: no button, no bands.',
    content: {
      en: { subject: 'A note from the Kallo team', preheader: '', html: [para('Hi {{name}},'), para('Write your note here.'), para('— The Kallo team')].join('\n') },
      vi: { subject: 'Lời nhắn từ đội ngũ Kallo', preheader: '', html: [para('Chào {{name}},'), para('Viết lời nhắn ở đây.'), para('— Đội ngũ Kallo')].join('\n') },
    },
  },
  { id: 'blank', label: 'Blank', description: 'Start from nothing but the logo and footer.', content: { en: { subject: '', preheader: '', html: '' }, vi: { subject: '', preheader: '', html: '' } } },
];

/** The block builders, for composing emails in code (scripts, tests). */
export const blocks = { heading, h2, para, point, callout, card, button, list, fine, image };
