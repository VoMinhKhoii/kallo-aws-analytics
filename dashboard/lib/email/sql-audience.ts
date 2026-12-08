import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '@/lib/admin/db/client';
import { EmailError } from './input';
import type { QueuedRecipient } from './store';

export const SQL_TIMEOUT_MS = 15_000;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONE = 'Write one query. A semicolon can only end it.';

/**
 * The query without its trailing semicolons, or an EmailError when it holds
 * more than one statement or does not start with SELECT or WITH. Semicolons
 * inside strings, quoted names, comments and dollar quotes do not count.
 */
export function singleStatement(input: string): string {
  const text = input.trim();
  let i = 0;
  let firstSemi = -1;
  let firstWord = '';
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '-' && next === '-') { while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++; continue; }
    if (c === '/' && next === '*') {
      let depth = 1; i += 2;
      while (i < text.length && depth) {
        if (text[i] === '/' && text[i + 1] === '*') { depth++; i += 2; } else if (text[i] === '*' && text[i + 1] === '/') { depth--; i += 2; } else i++;
      }
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === ';') { if (firstSemi < 0) firstSemi = i; i++; continue; }
    if (firstSemi >= 0) throw new EmailError(ONE);
    if (!firstWord && /[A-Za-z]/.test(c)) firstWord = /^[A-Za-z]+/.exec(text.slice(i))![0].toUpperCase();
    if (c === "'") {
      const escapes = /[Ee]/.test(text[i - 1] ?? '') && !/[A-Za-z0-9_]/.test(text[i - 2] ?? '');
      i++;
      while (i < text.length) {
        if (escapes && text[i] === '\\') { i += 2; continue; }
        if (text[i] === "'") { if (text[i + 1] === "'") { i += 2; continue; } break; }
        i++;
      }
      i++;
      continue;
    }
    if (c === '"') { i++; while (i < text.length) { if (text[i] === '"') { if (text[i + 1] === '"') { i += 2; continue; } break; } i++; } i++; continue; }
    if (c === '$' && !/[A-Za-z0-9_$]/.test(text[i - 1] ?? '')) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i))?.[0];
      if (tag) { const end = text.indexOf(tag, i + tag.length); i = end < 0 ? text.length : end + tag.length; continue; }
    }
    if (/[A-Za-z_]/.test(c)) { i += /^[A-Za-z0-9_$]+/.exec(text.slice(i))![0].length; continue; }
    i++;
  }
  const query = (firstSemi >= 0 ? text.slice(0, firstSemi) : text).trim();
  if (!query) throw new EmailError('Write a query that returns an email column.');
  if (firstWord !== 'SELECT' && firstWord !== 'WITH') throw new EmailError('Start the query with SELECT or WITH.');
  return query;
}

/**
 * The statement actually run: the founder's query as a subquery, capped at
 * `limit` rows, each row as JSON. The cap is a bound parameter on purpose: with
 * one, Postgres takes a single statement only, whatever singleStatement missed.
 */
export function wrapAudienceQuery(query: string, limit: number): SQL {
  return sql`${sql.raw(`SELECT to_jsonb(q) AS r FROM (\n${query}\n) AS q LIMIT `)}${Math.floor(limit)}`;
}

/** Lowercased, trimmed, valid emails only, one row per address (the first wins). */
export function normalizeSqlRows(rows: Record<string, unknown>[]): QueuedRecipient[] {
  if (rows.length && !rows.some(r => r && typeof r === 'object' && 'email' in r)) throw new EmailError('The query must return a column named email.');
  const seen = new Set<string>();
  const out: QueuedRecipient[] = [];
  for (const r of rows) {
    const email = typeof r?.email === 'string' ? r.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email) || seen.has(email)) continue;
    seen.add(email);
    const name = typeof r.name === 'string' ? r.name.trim().replace(/\s+/g, ' ') : '';
    out.push({
      email,
      userId: typeof r.user_id === 'string' && UUID.test(r.user_id) ? r.user_id.toLowerCase() : null,
      name: name || null,
      locale: typeof r.locale === 'string' && r.locale.trim().toLowerCase() === 'vi' ? 'vi' : 'en',
    });
  }
  return out;
}

function postgresError(error: unknown): { code: string; message: string } | null {
  for (let e: unknown = error, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, message, severity } = e as { code?: unknown; message?: unknown; severity?: unknown };
    if (typeof code === 'string' && typeof severity === 'string' && typeof message === 'string') return { code, message };
  }
  return null;
}

function explain(error: unknown): unknown {
  const pg = postgresError(error);
  if (!pg) return error;
  if (pg.code === '57014') return new EmailError(`The query ran longer than ${SQL_TIMEOUT_MS / 1000} seconds and was stopped. Narrow it down.`);
  if (pg.code === '25006') return new EmailError('Audience queries can only read. Remove the part that writes.');
  return new EmailError(`The query failed: ${pg.message}`);
}

/**
 * Run the founder's SELECT inside a read-only transaction with a statement
 * timeout, capped at `max` + 1 rows so an oversized audience is caught.
 */
export async function resolveSqlAudience(db: AppDb, text: string, max: number): Promise<QueuedRecipient[]> {
  const query = singleStatement(text);
  let rows: { r: Record<string, unknown> }[];
  try {
    rows = await db.transaction(async tx => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${SQL_TIMEOUT_MS}`));
      return (await tx.execute(wrapAudienceQuery(query, max + 1))) as unknown as { r: Record<string, unknown> }[];
    });
  } catch (error) { throw explain(error); }
  if (rows.length > max) throw new EmailError(`That audience is over ${max.toLocaleString('en')} people. Narrow it down and send in parts.`);
  return normalizeSqlRows(rows.map(row => row.r));
}
