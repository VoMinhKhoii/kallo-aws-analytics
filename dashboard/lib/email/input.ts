import { z } from 'zod';

// What the /email page sends. Shared by the forms and the server, which is the
// real check.

/** A failure whose message is safe and useful to show the founder as is. */
export class EmailError extends Error {}

export const MAX_PICKED = 500;
export const MAX_SQL_LENGTH = 20_000;
const localeContent = z.object({
  subject: z.string().max(300),
  preheader: z.string().max(300),
  html: z.string().max(200_000, 'The email body is over 200 KB. Gmail clips anything past about 100 KB.'),
});
export const contentSchema = z.object({ en: localeContent, vi: localeContent });

const isoDate = z.iso.date('Use a real date.').optional();
export const audienceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('everyone') }),
  z.object({
    kind: z.literal('group'),
    plan: z.enum(['any', 'paying', 'complimentary', 'free']),
    activity: z.enum(['any', 'active7', 'active30', 'inactive30']),
    language: z.enum(['any', 'en', 'vi']),
    joinedFrom: isoDate,
    joinedTo: isoDate,
  }),
  z.object({
    kind: z.literal('users'),
    userIds: z.array(z.string().uuid()).min(1, 'Pick at least one account.').max(MAX_PICKED, `At most ${MAX_PICKED} accounts.`).transform(ids => [...new Set(ids)]),
  }),
  z.object({
    kind: z.literal('sql'),
    sql: z.string().trim().min(1, 'Write a query that returns an email column.').max(MAX_SQL_LENGTH, `Keep the query under ${MAX_SQL_LENGTH.toLocaleString('en')} characters.`),
    label: z.string().trim().max(120).optional(),
  }),
]);
export type Audience = z.output<typeof audienceSchema>;
export type AudienceInput = z.input<typeof audienceSchema>;

export const providerSchema = z.enum(['ses', 'resend', 'cloudflare']);
export type ProviderId = z.output<typeof providerSchema>;

export const draftSchema = z.object({
  name: z.string().trim().min(1, 'Give the campaign a name.').max(120),
  content: contentSchema,
  audience: audienceSchema,
});
export type Draft = z.output<typeof draftSchema>;

/** The first line of a query that is not blank or a comment, for labels. */
export function firstSqlLine(query: string): string {
  const line = query.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('--')) ?? '';
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export function describeAudience(a: AudienceInput): string {
  if (a.kind === 'everyone') return 'Everyone';
  if (a.kind === 'sql') return `SQL: ${a.label?.trim() || firstSqlLine(a.sql)}`;
  if (a.kind === 'users') return `${a.userIds.length} picked account${a.userIds.length === 1 ? '' : 's'}`;
  const parts = [
    { any: '', paying: 'Paying', complimentary: 'On free Premium', free: 'Free plan' }[a.plan],
    { any: '', active7: 'logged a meal in 7 days', active30: 'logged a meal in 30 days', inactive30: 'no meal in 30 days' }[a.activity],
    { any: '', en: 'English', vi: 'Vietnamese' }[a.language],
    a.joinedFrom || a.joinedTo ? `joined ${a.joinedFrom ?? '…'} to ${a.joinedTo ?? 'now'}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Everyone';
}
