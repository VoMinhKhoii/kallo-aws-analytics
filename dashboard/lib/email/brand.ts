export const SITE_URL = 'https://kallo.fit';
/** A page in the app, in the reader's language. Supported installs handle the HTTPS link directly. Other readers continue on the web. */
export const appLink = (locale: Locale, route: 'logging' | 'circle' | 'dashboard') => `${SITE_URL}/${locale}/${route}`;
export const SUPPORT_EMAIL = 'support@kallo.fit';
// Served from this dashboard's public/ folder (static files skip the login
// check), so the renderer is given the origin to load them from.
export const LOGO_INK = '/email/kallo-wordmark-ink.png';
export const LOGO_WHITE = '/email/kallo-wordmark-white.png';

export const EMAIL_COLORS = {
  page: '#ffffff',
  paper: '#f0eae0',
  band: '#f3f1ec',
  ink: '#141413',
  text: '#141413',
  muted: '#6e6d66',
  border: '#e8e6dc',
  accent: '#c9a87c',
  accentWash: '#f1e8da',
  umber: '#695e4e',
  button: '#141413',
  buttonText: '#ffffff',
  footer: '#141413',
  footerText: '#b0aea5',
  footerRule: '#3d3d3a',
} as const;

export const COLOR_NAMES: Record<keyof typeof EMAIL_COLORS, string> = {
  page: 'Page (white)',
  paper: 'Paper (column)',
  band: 'Second band',
  ink: 'Ink (headings)',
  text: 'Body text',
  muted: 'Muted text',
  border: 'Hairline',
  accent: 'Accent (tan)',
  accentWash: 'Accent wash',
  umber: 'Umber',
  button: 'Button (ink)',
  buttonText: 'Button text',
  footer: 'Footer',
  footerText: 'Footer text',
  footerRule: 'Footer rule',
};

export const FONT_SANS = "'Helvetica Neue',Helvetica,Arial,sans-serif";
export const FONT_SERIF = "Georgia,'Times New Roman',serif";
// Gmail strips web fonts, so numbers use the body stack.
export const NUMBER_STYLE = `font-family:${FONT_SANS};font-variant-numeric:lining-nums tabular-nums;font-weight:500`;
// Bold Helvetica on iOS draws Vietnamese letters unevenly, so buttons use the system font.
export const BUTTON_STYLE = "padding:12px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:17px;line-height:24px;font-weight:600";

/** Separate sections within the same card. */
export const SECTION_BREAK = '<!-- section -->';

export const LOCALES = ['en', 'vi'] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', vi: 'Vietnamese' };

export const FOOTER: Record<Locale, { support: string; sentTo: string; why: string; unsubscribe: string; defaultName: string }> = {
  en: {
    support: 'For support or feedback, email',
    sentTo: 'This email was sent to',
    why: 'because you signed up for Kallo.',
    unsubscribe: 'Unsubscribe',
    defaultName: 'there',
  },
  vi: {
    support: 'Để được hỗ trợ hoặc gửi góp ý, vui lòng liên hệ',
    sentTo: 'Email này được gửi tới',
    why: 'vì bạn đã đăng ký Kallo.',
    unsubscribe: 'Hủy đăng ký',
    defaultName: 'bạn',
  },
};
