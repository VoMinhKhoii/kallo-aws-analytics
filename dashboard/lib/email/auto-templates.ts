import 'server-only';
import { sql } from 'drizzle-orm';
import type { AppDb } from '@/lib/admin/db/client';
import type { Locale } from './brand';
import { EmailError, type ProviderId } from './input';
import { sendAll } from './providers';
import { htmlToText } from './render';
import { filled, overrideProblem, parseVariables, sampleValues, type AutoContent, type AutoLocale, type AutoSummary, type AutoTemplate } from './auto-check';

export const AUTO_TABLE_MISSING = 'Kallo has not created the email templates table yet.';

interface Raw {
  key: string; locale: Locale; description: string; variables: unknown;
  default_subject: string; default_html: string; default_text: string; defaults_synced_at: string | Date;
  override_enabled: boolean; override_subject: string | null; override_html: string | null; override_text: string | null;
  override_updated_at: string | Date | null; override_updated_by_email: string | null;
}

const iso = (v: string | Date | null) => v === null ? null : new Date(v).toISOString();

function pgCode(error: unknown): string | null {
  for (let e: unknown = error, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, severity } = e as { code?: unknown; severity?: unknown };
    if (typeof code === 'string' && typeof severity === 'string') return code;
  }
  return null;
}

/** Postgres errors the founder can act on, as plain words. Anything else is rethrown. */
export function explainAutoError(error: unknown): never {
  const code = pgCode(error);
  if (code === '42P01' || code === '42703') throw new EmailError(AUTO_TABLE_MISSING);
  if (code === '42501') throw new EmailError('The admin database user is not allowed to change public.email_templates. Kallo’s migration needs to grant it.');
  throw error;
}

export async function autoTableExists(db: AppDb): Promise<boolean> {
  const [row] = (await db.execute(sql`SELECT to_regclass('public.email_templates')::text AS t`)) as unknown as { t: string | null }[];
  return Boolean(row?.t);
}

export async function listAutoTemplates(db: AppDb): Promise<AutoSummary[]> {
  const rows = (await db.execute(sql`
    SELECT key, locale, description, override_enabled, (override_subject IS NOT NULL OR override_html IS NOT NULL OR override_text IS NOT NULL) AS has_override
    FROM public.email_templates ORDER BY key, locale
  `)) as unknown as { key: string; locale: Locale; description: string; override_enabled: boolean; has_override: boolean }[];
  const byKey = new Map<string, AutoSummary>();
  for (const r of rows) {
    const item = byKey.get(r.key) ?? { key: r.key, description: r.description, locales: {} };
    if (r.locale === 'en' || !item.description) item.description = r.description;
    item.locales[r.locale] = { overrideEnabled: r.override_enabled, hasOverride: r.has_override };
    byKey.set(r.key, item);
  }
  return [...byKey.values()];
}

export async function getAutoTemplate(db: AppDb, key: string): Promise<AutoTemplate | null> {
  const rows = (await db.execute(sql`
    SELECT key, locale, description, variables, default_subject, default_html, default_text, defaults_synced_at,
      override_enabled, override_subject, override_html, override_text, override_updated_at, override_updated_by_email
    FROM public.email_templates WHERE key = ${key} ORDER BY locale
  `)) as unknown as Raw[];
  if (!rows.length) return null;
  const en = rows.find(r => r.locale === 'en') ?? rows[0];
  const locales: AutoTemplate['locales'] = {};
  for (const r of rows) {
    const hasOverride = r.override_subject !== null || r.override_html !== null || r.override_text !== null;
    locales[r.locale] = {
      locale: r.locale,
      variables: parseVariables(r.variables),
      defaults: { subject: r.default_subject, html: r.default_html, text: r.default_text },
      defaultsSyncedAt: iso(r.defaults_synced_at)!,
      overrideEnabled: r.override_enabled,
      override: hasOverride ? { subject: r.override_subject ?? '', html: r.override_html ?? '', text: r.override_text ?? '' } : null,
      overrideUpdatedAt: iso(r.override_updated_at),
      overrideUpdatedByEmail: r.override_updated_by_email,
    } satisfies AutoLocale;
  }
  return { key: en.key, description: en.description, locales };
}

async function locale(db: AppDb, key: string, lang: Locale) {
  const template = await getAutoTemplate(db, key);
  const one = template?.locales[lang];
  if (!template || !one) throw new EmailError('That email no longer exists in Kallo.');
  return one;
}

function check(content: AutoContent, one: AutoLocale) {
  const problem = overrideProblem(content, one.variables, one.defaults);
  if (problem) throw new EmailError(problem);
}

/** Saves the founder's version. `enabled` false keeps it as a draft Kallo does not send. */
export async function saveOverride(db: AppDb, key: string, lang: Locale, content: AutoContent, enabled: boolean, byEmail: string): Promise<void> {
  const one = await locale(db, key, lang);
  check(content, one);
  await db.execute(sql`
    UPDATE public.email_templates
    SET override_subject = ${content.subject}, override_html = ${content.html}, override_text = ${content.text},
      override_enabled = ${enabled}, override_updated_at = now(), override_updated_by_email = ${byEmail}
    WHERE key = ${key} AND locale = ${lang}
  `);
}

/** Turns a saved version on or off. Turning on checks it again, since Kallo's variables can change. */
export async function setOverrideEnabled(db: AppDb, key: string, lang: Locale, enabled: boolean, byEmail: string): Promise<void> {
  const one = await locale(db, key, lang);
  if (enabled) {
    if (!one.override) throw new EmailError('There is no saved version to turn on. Save one first.');
    check(one.override, one);
  }
  await db.execute(sql`
    UPDATE public.email_templates SET override_enabled = ${enabled}, override_updated_at = now(), override_updated_by_email = ${byEmail}
    WHERE key = ${key} AND locale = ${lang}
  `);
}

/** Drops the founder's version: Kallo sends its default again. */
export async function resetOverride(db: AppDb, key: string, lang: Locale, byEmail: string): Promise<void> {
  await locale(db, key, lang);
  await db.execute(sql`
    UPDATE public.email_templates
    SET override_enabled = false, override_subject = NULL, override_html = NULL, override_text = NULL,
      override_updated_at = now(), override_updated_by_email = ${byEmail}
    WHERE key = ${key} AND locale = ${lang}
  `);
}

/** A test of what is on screen, filled with sample values and marked [Test]. Never logged. */
export async function sendAutoTest(provider: ProviderId, content: AutoContent, template: AutoTemplate, lang: Locale, to: string[], origin: string, fetcher?: typeof fetch): Promise<{ to: string; ok: boolean; error?: string }[]> {
  if (!content.subject.trim() || !content.html.trim()) throw new EmailError('Add a subject and the HTML version before sending a test.');
  const one = template.locales[lang];
  if (!one) throw new EmailError('That email no longer exists in this language.');
  const out = filled(content, sampleValues(one.variables, lang));
  const url = `${origin}/api/email/unsubscribe?test=1`;
  const results = await sendAll(provider, to.map(email => ({ to: email, subject: `[Test] ${out.subject}`, html: out.html, text: out.text || htmlToText(out.html), unsubscribeUrl: url })), fetcher);
  return results.map((r, i) => ({ to: to[i], ok: r.status === 'sent', ...(r.status === 'sent' ? {} : { error: r.error }) }));
}
