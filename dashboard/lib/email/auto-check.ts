import { escapeHtml, greeting } from './frame';
import type { Locale } from './brand';

export interface AutoVariable { name: string; required: boolean; description: string; example?: string }
export interface AutoContent { subject: string; html: string; text: string }
export interface AutoLocale {
  locale: Locale;
  variables: AutoVariable[];
  defaults: AutoContent;
  defaultsSyncedAt: string;
  overrideEnabled: boolean;
  override: AutoContent | null;
  overrideUpdatedAt: string | null;
  overrideUpdatedByEmail: string | null;
}
export interface AutoTemplate { key: string; description: string; locales: Partial<Record<Locale, AutoLocale>> }
export interface AutoSummary { key: string; description: string; locales: Partial<Record<Locale, { overrideEnabled: boolean; hasOverride: boolean }>> }

export const AUTO_GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Sign-in and account', keys: ['auth_otp_signin', 'auth_otp_reauthentication', 'auth_link_confirm', 'auth_link_invite', 'auth_link_recovery', 'auth_link_email_change'] },
  { title: 'Waitlist', keys: ['waitlist_confirm', 'waitlist_welcome'] },
  { title: 'Launch', keys: ['launch_welcome', 'launch_prize', 'mission_complete_log_meals', 'mission_complete_invite_friends', 'mission_reminder_log_meals', 'mission_reminder_invite_friends'] },
];

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map(m => m[1]))];
}

/**
 * Why Kallo would ignore this override, or null. A required variable must
 * appear in the HTML and in the plain text wherever Kallo's default has it
 * there, and somewhere in the email in any case. Unknown placeholders would
 * reach the reader as literal {{braces}}.
 */
export function overrideProblem(content: AutoContent, variables: AutoVariable[], defaults: AutoContent): string | null {
  if (!content.subject.trim()) return 'Add a subject.';
  if (!content.html.trim()) return 'Add the HTML version.';
  if (!content.text.trim()) return 'Add the plain-text version.';
  const known = new Set(variables.map(v => v.name));
  const unknown = placeholders(`${content.subject}\n${content.html}\n${content.text}`).filter(n => !known.has(n));
  if (unknown.length) return `Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown.map(n => `{{${n}}}`).join(', ')}. This email knows ${variables.length ? variables.map(v => `{{${v.name}}}`).join(', ') : 'no placeholders'}.`;
  for (const v of variables.filter(x => x.required)) {
    const has = (s: string) => placeholders(s).includes(v.name);
    const shown = (html: string) => has(html.replace(/<!--[\s\S]*?(?:-->|$)/g, ''));
    const parts = [
      { label: 'the HTML', needed: shown(defaults.html), present: shown(content.html) },
      { label: 'the plain text', needed: has(defaults.text), present: has(content.text) },
    ];
    const missing = parts.filter(p => p.needed && !p.present).map(p => p.label);
    if (missing.length) return `{{${v.name}}} is required in ${missing.join(' and ')}. Without it Kallo sends its default instead.`;
    if (!has(content.subject) && !shown(content.html) && !has(content.text)) return `{{${v.name}}} is required. Without it Kallo sends its default instead.`;
  }
  return null;
}

const SAMPLE: Record<string, string> = { code: '483920', otp: '483920', token: '483920', lucky_number: '42', name: 'Mai', display_name: 'Mai', email: 'someone@example.com', new_email: 'new@example.com' };

/** A stand-in value for a placeholder: Kallo's example if it gave one, else a guess from the name. */
export function sampleValue(v: AutoVariable): string {
  if (v.example) return v.example;
  if (Object.hasOwn(SAMPLE, v.name)) return SAMPLE[v.name];
  if (/(url|link)$/i.test(v.name)) return 'https://kallo.fit/example';
  if (/days?$/i.test(v.name)) return '7';
  if (/(_at|date)$/i.test(v.name)) return new Date(Date.UTC(2026, 11, 14)).toLocaleDateString('en-GB', { dateStyle: 'medium' });
  if (/(number|count|total|meals|friends)$/i.test(v.name)) return '3';
  if (/code$/i.test(v.name)) return '483920';
  return `[${v.name}]`;
}

export function sampleValues(variables: AutoVariable[], locale: Locale = 'en'): Record<string, string> {
  return Object.fromEntries(variables.map(v => [v.name, v.name === 'greeting' ? greeting(locale, 'Mai') : sampleValue(v)]));
}

/** Fills {{name}} placeholders the way Kallo does: values are HTML-escaped in HTML. Unknown ones stay as written. */
export function fill(template: string, values: Record<string, string>, html: boolean): string {
  return template.replace(PLACEHOLDER, (whole, key: string) => Object.hasOwn(values, key) ? (html ? escapeHtml(values[key]) : values[key]) : whole);
}

export function filled(content: AutoContent, values: Record<string, string>): AutoContent {
  return { subject: fill(content.subject, values, false), html: fill(content.html, values, true), text: fill(content.text, values, false) };
}

/** Kallo's variables column, read defensively: anything malformed is dropped. */
export function parseVariables(raw: unknown): AutoVariable[] {
  const list = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return []; } })() : raw;
  if (!Array.isArray(list)) return [];
  return list.flatMap(v => v && typeof v === 'object' && typeof v.name === 'string' && /^[A-Za-z0-9_]+$/.test(v.name)
    ? [{ name: v.name, required: v.required === true, description: typeof v.description === 'string' ? v.description : '', ...(typeof v.example === 'string' ? { example: v.example } : {}) }]
    : []);
}
