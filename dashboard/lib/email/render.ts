import { FOOTER, LOGO_INK, LOGO_WHITE, SECTION_BREAK, SITE_URL, SUPPORT_EMAIL, type Locale } from './brand';
import { cleanName, escapeHtml, greeting, messageFrame } from './frame';
export { escapeHtml } from './frame';

// One renderer for the editor preview, test sends and the real send, so what
// the founder sees is byte-for-byte what recipients get.

export interface LocaleContent { subject: string; preheader: string; html: string }
export type CampaignContent = Record<Locale, LocaleContent>;
export interface Recipient { email: string; name: string | null; locale: Locale }
export interface RenderedEmail { locale: Locale; subject: string; preheader: string; html: string; text: string }

export const MERGE_TAGS = ['greeting', 'name', 'email', 'unsubscribe_url'] as const;
const TAG = /\{\{\s*([A-Za-z0-9_]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;

/** A language has a version once it has both a subject and a body. */
export function hasVersion(content: CampaignContent, locale: Locale): boolean {
  return Boolean(content[locale].subject.trim() && content[locale].html.trim());
}

/** A language with no version falls back to English. */
export function pickLocale(content: CampaignContent, wanted: Locale): Locale {
  return hasVersion(content, wanted) ? wanted : 'en';
}

export function unknownTagMessage(tags: string[]): string {
  const known = MERGE_TAGS.map(t => `{{${t}}}`);
  return `Unknown merge tag${tags.length > 1 ? 's' : ''}: ${tags.join(', ')}. Use ${known.slice(0, -1).join(', ')} or ${known.at(-1)}.`;
}

/** Why this content cannot be sent yet, or null. The server and the editor both use it. */
export function contentProblem(content: CampaignContent): string | null {
  if (!hasVersion(content, 'en')) return 'The English version needs a subject and a body. Other languages fall back to it.';
  const tags = unknownTags(content);
  return tags.length ? unknownTagMessage(tags) : null;
}

/** Merge tags the renderer does not know, e.g. a typo like {{nmae}}. */
export function unknownTags(content: CampaignContent): string[] {
  const found = new Set<string>();
  for (const c of Object.values(content)) for (const text of [c.subject, c.preheader, c.html]) {
    for (const m of text.matchAll(TAG)) if (!(MERGE_TAGS as readonly string[]).includes(m[1])) found.add(m[0]);
  }
  return [...found];
}

// {{name|friend}}: the text after | stands in when the value is empty, before
// the per-language default ("there" / "bạn").
function merge(template: string, values: Record<string, string>, defaults: Record<string, string>, html: boolean): string {
  if (!values.name) template = template.replace(/\bHi[ \t]+\{\{\s*name\s*\}\}/gi, 'Hi');
  return template.replace(TAG, (whole, key: string, fallback?: string) => {
    // Own keys only: {{constructor}} must not reach Object.prototype.
    if (!Object.hasOwn(values, key)) return whole;
    const value = values[key] || fallback || (Object.hasOwn(defaults, key) ? defaults[key] : '') || '';
    return html ? escapeHtml(value) : value;
  });
}

/** `assetOrigin` serves the logos: this dashboard's origin when sending, the page's own in the preview. */
export function renderEmail(content: CampaignContent, recipient: Recipient, unsubscribeUrl: string, assetOrigin: string): RenderedEmail {
  const locale = pickLocale(content, recipient.locale);
  const c = content[locale];
  const footer = FOOTER[locale];
  const name = cleanName(recipient.name);
  const values = { greeting: greeting(locale, name), name, email: recipient.email, unsubscribe_url: unsubscribeUrl };
  const defaults = { name: footer.defaultName };
  const subject = merge(c.subject, values, defaults, false).replace(/\s+/g, ' ').trim();
  const preheader = merge(c.preheader, values, defaults, false).trim();
  const body = merge(c.html, values, defaults, true);
  const html = layout({ locale, preheader, body, email: recipient.email, unsubscribeUrl, assetOrigin });
  const text = [htmlToText(body), '', '—', `${footer.support} ${SUPPORT_EMAIL}.`, `${footer.sentTo} ${recipient.email} ${footer.why}`, `${footer.unsubscribe}: ${unsubscribeUrl}`, SITE_URL].join('\n');
  return { locale, subject, preheader, html, text };
}

export function layout({ locale, preheader, body, email, unsubscribeUrl, assetOrigin }: { locale: Locale; preheader: string; body: string; email: string; unsubscribeUrl: string; assetOrigin: string }): string {
  const f = FOOTER[locale];
  // The preview line inbox apps show next to the subject, then ~1,300
  // invisible characters so phone notifications and snippets stop there
  // instead of running on into the logos' alt text and the body.
  const hidden = preheader ? `<div style="display:none!important;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${escapeHtml(preheader)}${' &#8199;&#847;&shy;'.repeat(440)}</div>` : '';
  const sections = body.split(SECTION_BREAK).map(part => part.trim()).filter(Boolean);
  const link = 'color:#63625c;text-decoration:underline';
  const footer = `<p style="margin:8px 0 0">${escapeHtml(f.sentTo)} <span>${escapeHtml(email)}</span> ${escapeHtml(f.why)} <a href="${escapeHtml(unsubscribeUrl)}" style="${link}">${escapeHtml(f.unsubscribe)}</a>.</p>`;
  return messageFrame({
    locale, hidden, footer, ink: assetOrigin + LOGO_INK, white: assetOrigin + LOGO_WHITE,
    body: sections.map((part, i) => i ? `<div style="padding-top:24px">${part}</div>` : part).join('\n'),
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', middot: '·', zwnj: '' };

/** The plain-text part. A missing text/plain part is a strong spam signal. */
export function htmlToText(html: string): string {
  const counters: (number | null)[] = [];
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, '').trim();
      if (href === `mailto:${text}`) return text;
      return !text || text === href ? href : `${text} (${href})`;
    })
    .replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(\/?)(ol|ul|li)\b[^>]*>/gi, (_, closing: string, tag: string) => {
      const kind = tag.toLowerCase();
      if (kind === 'li') {
        if (closing) return '';
        const index = counters.at(-1);
        if (index == null) return '\n- ';
        counters[counters.length - 1] = index + 1;
        return `\n${index + 1}. `;
      }
      if (!closing) {
        counters.push(kind === 'ol' ? 0 : null);
        return '';
      }
      counters.pop();
      return counters.length ? '\n' : '\n\n';
    })
    .replace(/<\/(p|h[1-6]|div|tr|table|blockquote)>/gi, '\n\n')
    .replace(/<hr\b[^>]*>/gi, '\n———\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[\da-f]+|[a-z\d]+);/gi, (whole, name: string) => {
      if (name[0] === '#') { const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10); return code === 847 ? '' : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole; }
      const lower = name.toLowerCase();
      return Object.hasOwn(ENTITIES, lower) ? ENTITIES[lower] : whole;
    })
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
