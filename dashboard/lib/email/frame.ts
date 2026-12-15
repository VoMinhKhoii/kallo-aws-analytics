import { FONT_SANS, FOOTER, NUMBER_FONT_FACE, NUMBER_STYLE, SITE_URL, SUPPORT_EMAIL, type Locale } from './brand';

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function supportLine(locale: Locale, linkStyle: string): string {
  return `${escapeHtml(FOOTER[locale].support)} <a href="mailto:${SUPPORT_EMAIL}" style="${linkStyle}">${SUPPORT_EMAIL}</a>.`;
}

// Let the reader supply the area around the message, including the logo row.
// Forcing "light only" creates a white rectangle below Gmail's dark sender row.
export const EMAIL_COLOR_META = '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">';

// Gmail ignores prefers-color-scheme. Blend only the white PNG's pixels
// against the native backdrop. Never paint a box behind the transparent logo.
export const GMAIL_LOGO_CSS = `
u + .kallo-mail .k-logo-light{display:none!important}
u + .kallo-mail .k-logo-dark{display:block!important;max-height:none!important;overflow:visible!important;mix-blend-mode:difference}`;

const logoStyle = `width:96px;height:auto;margin:0;border:0;font:700 30px/36px ${FONT_SANS};letter-spacing:-2px`;

// The logo sits inside the copy panel by default. The footer stays on the inbox surface.
// Aurora and Dark match the Flutter sent bubble (hover) and PrimaryFill.
const darkPalettes = {
  flat: { bubble: '#2c2416', ink: '#fefbf6', button: '#fefbf6', label: '#2c2416' },
  aurora: { bubble: '#2c272d', ink: '#f4f0ec', button: '#ffd2b0', label: '#141413' },
  dark: { bubble: '#3d352b', ink: '#f2f1ec', button: '#524636', label: '#f2f1ec' },
} as const;
export type DarkMode = keyof typeof darkPalettes;
export type FixedTheme = 'flat' | 'aurora' | 'light';
const light = { bubble: '#f0eae0', ink: '#141413', button: '#695e4e', label: '#ffffff' };
const auroraSweep = 'linear-gradient(to bottom right,#ffd2b0,#dcc4ff)';

const mobileStyles = `
@media screen and (max-width:560px){
  .header{padding-left:20px!important;padding-right:20px!important}
  .copy{padding-left:20px!important;padding-right:20px!important}
}`;

const darkLogo = `
  .k-logo-light{display:none!important}
  .k-logo-dark{display:block!important;max-height:none!important;overflow:visible!important}`;

function darkStyles(mode: DarkMode) {
  const p = darkPalettes[mode];
  const sweep = mode === 'aurora' ? `background-image:${auroraSweep}!important;` : '';
  return `
  .copy{background-color:${p.bubble}!important;color:${p.ink}!important}
  .copy p,.copy li,.copy h1,.copy h2,.copy h3,.copy .k-ink,.copy .k-dot,.copy .k-muted,.copy a,.copy strong,.number{color:${p.ink}!important}
  .cta{background-color:${p.button}!important;${sweep}}
  .copy .k-card,.copy .k-callout,.copy .k-dot{background-color:${p.bubble}!important}
  .copy .k-btn{background-color:${p.button}!important}
  .copy .k-btn a,.copy .cta a{color:${p.label}!important}`;
}


export function cleanName(value?: string | null) {
  const name = value?.trim().replace(/\s+/g, ' ') ?? '';
  return name.includes('@') ? '' : name;
}

export function greeting(locale: Locale, name: string) {
  return locale === 'vi' ? `Chào ${name || 'bạn'},` : name ? `Hi ${name},` : 'Hi,';
}

export type Mode = DarkMode | { fixed: FixedTheme };
const table = 'role="presentation" border="0" cellpadding="0" cellspacing="0"';
function colors(mode: Mode) {
  return typeof mode === 'object' && mode.fixed !== 'light' ? darkPalettes[mode.fixed] : light;
}

export function primaryButton(label: string, url: string, mode: Mode = 'flat') {
  const palette = colors(mode);
  const fixed = typeof mode === 'object' ? mode.fixed : undefined;
  return `<table ${table} width="100%"><tr><td align="center" style="padding:8px 0 26px">
<table ${table}><tr><td class="cta" style="background-color:${palette.button};${fixed === 'aurora' ? `background-image:${auroraSweep};` : ''}border-radius:30px">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 26px;font:600 16px/22px ${FONT_SANS};text-decoration:none;color:${palette.label}">${escapeHtml(label)}</a>
</td></tr></table></td></tr></table>`;
}

export function messageFrame({ locale, ink, white, body, hidden = '', footer = '', mode = 'flat', logoPosition = 'inside' }: {
  locale: Locale; ink: string; white: string; body: string; hidden?: string; footer?: string;
  mode?: Mode; logoPosition?: 'outside' | 'inside';
}) {
  const fixed = typeof mode === 'object' ? mode.fixed : undefined;
  const isDark = fixed === 'flat' || fixed === 'aurora';
  const palette = colors(mode);
  // The sender already identifies Kallo. A decorative logo must not become
  // the first word of the notification snippet or the plain-text part.
  const header = `<img class="k-logo-light" src="${escapeHtml(ink)}" alt="" width="96" height="37" style="display:block;${logoStyle}">`;
  const alternate = `<!--[if !mso]><!--><img class="k-logo-dark" src="${escapeHtml(white)}" alt="" width="96" height="36" style="display:none;max-height:0;overflow:hidden;${logoStyle}"><!--<![endif]-->`;
  // An inside logo follows the card's palette. Outside, it follows the inbox.
  const inside = logoPosition === 'inside';
  const fixedLogo = inside && fixed;
  const logos = fixedLogo && isDark
    ? `<img class="k-logo-dark" src="${escapeHtml(white)}" alt="" width="96" height="36" style="display:block;${logoStyle}">`
    : header + alternate;
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${EMAIL_COLOR_META}
${body.includes(NUMBER_STYLE) ? NUMBER_FONT_FACE : ''}
<style>:root{color-scheme:light dark;supported-color-schemes:light dark}${mobileStyles}${GMAIL_LOGO_CSS}
${fixed === 'aurora' ? 'u + .kallo-mail .cta{background-image:none!important}' : ''}
@media (prefers-color-scheme:dark){${fixedLogo ? '' : darkLogo}
  .note,.note a{color:#aaa9a3!important}${typeof mode === 'string' ? darkStyles(mode) : ''}}
</style></head>
<body class="kallo-mail" style="margin:0;padding:0;-webkit-text-size-adjust:100%">${hidden}
<table ${table} width="100%"><tr><td align="center">
<table ${table} class="message" width="100%" style="width:100%;max-width:740px">
${inside ? '' : `<tr><td class="header" align="left" style="padding:16px 44px 24px">
${logos}
</td></tr>`}
<tr><td class="copy" align="left" style="padding:34px 44px 30px;border-radius:18px;background-color:${palette.bubble};font-family:${FONT_SANS};font-size:16px;line-height:26px;color:${palette.ink}">
${inside ? `<div style="margin:0 0 24px">${logos}</div>` : ''}${body}
</td></tr>
<tr><td class="note" align="center" style="padding:22px 16px;font:14px/22px ${FONT_SANS};color:#63625c">
<p style="margin:0 0 4px">${supportLine(locale, 'color:#63625c;text-decoration:underline')}</p>
<a href="${SITE_URL}" style="color:#63625c">kallo.fit</a>${footer}
</td></tr></table></td></tr></table>
</body></html>`;
}
