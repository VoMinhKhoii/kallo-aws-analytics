import { readFileSync } from 'node:fs';
import { LOGO_INK, LOGO_WHITE, NUMBER_STYLE, SITE_URL, type Locale } from '../lib/email/brand';
import { cleanName, escapeHtml, greeting, messageFrame, primaryButton, type Mode } from '../lib/email/frame';
import { htmlToText } from '../lib/email/render';

const wordmark = (id: string, path: string) => ({
  filename: `${id}.png`,
  content_id: id,
  content: readFileSync(new URL('../public' + path, import.meta.url)).toString('base64'),
});
const ink = wordmark('kallo-ink', LOGO_INK);
const white = wordmark('kallo-white', LOGO_WHITE);
function copy(locale: Locale, number: string) {
  if (locale === 'vi') return {
    subject: `Cảm ơn vì đã đến! 🎉 Con số may mắn của bạn là ${number} 🍀`,
    intro: [
      'Cảm ơn bạn thật nhiều vì đã tin tưởng đồng hành cùng tụi mình và trở thành một trong những người đầu tiên trải nghiệm Kallo.',
      'Như một lời tri ân nhỏ gửi tới những người bạn đầu tiên, tụi mình đã kích hoạt sẵn <strong>7 ngày dùng thử Kallo Premium miễn phí</strong> cho tài khoản của bạn, kèm theo một con số may mắn dành riêng cho bạn.',
    ],
    label: 'Số may mắn của bạn là',
    draw: [
      'Mỗi tuần, tụi mình sẽ công bố 5 con số trúng thưởng trên Threads, Facebook và Instagram của Kallo.',
      `Để tham gia, hãy bình luận <strong>${number}</strong> dưới bài đăng quay số của Kallo trên Facebook, Instagram hoặc Threads.`,
      'Theo dõi bài đăng tiếp theo. Nếu số của bạn trúng thưởng, hãy nhắn cho Kallo kèm ảnh chụp màn hình email này và địa chỉ email đăng ký để nhận thêm <strong>30 ngày Kallo Premium miễn phí</strong> nhé!',
      'Trong lúc chờ quay số, Kallo còn rất nhiều phần quà hấp dẫn đang chờ bạn qua các nhiệm vụ ngay trong app 🎁 Mong bạn sẽ có những trải nghiệm thật vui và trọn vẹn cùng Kallo nhé!',
    ],
    cta: 'Ghi lại bữa ăn đầu tiên',
    closing: 'Một lần nữa cảm ơn bạn vì đã ở đây cùng Kallo ngay từ những bước đầu tiên. Hy vọng Kallo sẽ là người bạn đồng hành giúp bạn đạt được mục tiêu của mình. Cùng cố lên nhé!&nbsp;💪',
    signature: 'Thân mến,<br>Đội ngũ Kallo',
    reminder: 'Mỗi tài khoản chỉ có một số may mắn. Hãy lưu email này để tra cứu khi cần.',
  };
  return {
    subject: `Thanks for joining us! 🎉 Your lucky number is ${number} 🍀`,
    intro: [
      'Thank you so much for believing in us and being among the first to try Kallo.',
      'As a little thank-you, we’ve already activated a <strong>7-day free trial of Kallo Premium</strong> on your account. We’ve also picked a lucky number just for you!',
    ],
    label: 'Your lucky number',
    draw: [
      'Every week, we’ll announce 5 winning numbers on Kallo’s Threads account.',
      `Find our giveaway post on Facebook, Instagram or Threads and comment with your lucky number <strong>${number}</strong>.`,
      'Check our next post for the winning numbers. If yours is on the list, send Kallo a direct message with a screenshot of this email and the email address you used to sign up. You’ll get <strong>30 more days of Kallo Premium</strong> for free!',
      'While you wait for the draw, there are plenty more gifts waiting for you through the missions inside the app 🎁 We hope you enjoy exploring Kallo!',
    ],
    cta: 'Log your first meal',
    closing: 'Thanks again for being here from the very beginning. We hope Kallo helps you reach your goals. Let’s do this together!&nbsp;💪',
    signature: 'Warmly,<br>The Kallo team',
    reminder: 'Each account has one lucky number. Save this email for future draws.',
  };
}

const paragraph = (html: string) => `<p style="margin:0 0 16px">${html}</p>`;
/** Adaptive preview, or one specific design for comparing actual inbox renders. */
export function activationPreview(
  locale: Locale,
  displayName: string | null | undefined,
  luckyNumber: number,
  mode: Mode = 'flat',
  logoPosition: 'outside' | 'inside' = 'inside',
) {
  if (!Number.isInteger(luckyNumber) || luckyNumber < 1 || luckyNumber > 999) throw new Error('Expected a lucky number from 1 to 999.');
  const number = String(luckyNumber);
  const name = cleanName(displayName);
  const c = copy(locale, number);
  const body = `${paragraph(escapeHtml(greeting(locale, name)))}
${c.intro.map(paragraph).join('')}
<p style="margin:28px 0 16px;text-align:center">${c.label}<br>
<span class="number" style="display:inline-block;margin-top:4px;${NUMBER_STYLE};font-size:56px;line-height:60px;font-weight:400;color:inherit">${number}</span></p>
<p style="margin:0 0 24px;text-align:center;font-size:14px;line-height:22px">${c.reminder}</p>
${c.draw.map(paragraph).join('')}
${primaryButton(c.cta, `${SITE_URL}/${locale}/logging`, mode)}
${paragraph(c.closing)}<p style="margin:0">${c.signature}</p>`;
  const html = messageFrame({ locale, body, mode, logoPosition, ink: `cid:${ink.content_id}`, white: `cid:${white.content_id}` });
  const attachments = [ink, white].filter(a => html.includes(`src="cid:${a.content_id}"`));
  return { subject: c.subject, html, text: htmlToText(html), attachments };
}
