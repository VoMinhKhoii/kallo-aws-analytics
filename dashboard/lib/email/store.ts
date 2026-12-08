import type { Locale } from './brand';
import type { CampaignContent } from './render';
import { EmailError, type Audience, type Draft, type ProviderId } from './input';

// The kallo-admin-email D1 database (migrations/). Only the slice of the D1
// binding used here is typed, as in lib/traces/d1.ts.
export interface Stmt {
  bind(...values: unknown[]): Stmt;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface EmailDb { prepare(query: string): Stmt; batch(statements: Stmt[]): Promise<{ results?: unknown[]; meta?: { changes: number } }[]> }

export async function emailStore(): Promise<EmailDb | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    return (getCloudflareContext().env as { EMAIL_DB?: EmailDb }).EMAIL_DB ?? null;
  } catch { return null; }
}

export type CampaignStatus = 'draft' | 'sending' | 'sent' | 'canceled';
export type SendStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'skipped';
export type Counts = Record<SendStatus, number>;
export interface CampaignRow { id: string; name: string; status: CampaignStatus; audience: Audience; provider: ProviderId | null; sender: string | null; total: number; createdAt: string; updatedAt: string; startedAt: string | null; finishedAt: string | null; paused: boolean; counts: Counts }
export interface Campaign extends CampaignRow { content: CampaignContent }
export interface QueuedRecipient { email: string; userId: string | null; name: string | null; locale: Locale }
export interface Suppression { email: string; reason: 'unsubscribed' | 'bounced' | 'manual'; campaignId: string | null; createdAt: string }

/** A sending row left unanswered this long is not retried: it may have gone out. */
export const STALE_CLAIM_MS = 10 * 60_000;

interface Raw { id: string; name: string; status: CampaignStatus; content?: string; audience: string; provider: ProviderId | null; sender: string | null; total: number; created_at: string; updated_at: string; started_at: string | null; finished_at: string | null; paused: number | null; queued: number | null; sending: number | null; sent: number | null; failed: number | null; skipped: number | null }
const counted = `SELECT campaign_id, sum(status='queued') AS queued, sum(status='sending') AS sending, sum(status='sent') AS sent, sum(status='failed') AS failed, sum(status='skipped') AS skipped FROM email_sends`;
const row = (r: Raw): CampaignRow => ({ id: r.id, name: r.name, status: r.status, audience: JSON.parse(r.audience), provider: r.provider, sender: r.sender, total: r.total, createdAt: r.created_at, updatedAt: r.updated_at, startedAt: r.started_at, finishedAt: r.finished_at, paused: Boolean(r.paused), counts: { queued: r.queued ?? 0, sending: r.sending ?? 0, sent: r.sent ?? 0, failed: r.failed ?? 0, skipped: r.skipped ?? 0 } });

export async function listCampaigns(db: EmailDb): Promise<CampaignRow[]> {
  const { results } = await db.prepare(`SELECT c.id, c.name, c.status, c.audience, c.provider, c.sender, c.total, c.created_at, c.updated_at, c.started_at, c.finished_at, c.paused, s.queued, s.sending, s.sent, s.failed, s.skipped
    FROM email_campaigns c LEFT JOIN (${counted} GROUP BY campaign_id) s ON s.campaign_id = c.id ORDER BY c.updated_at DESC LIMIT 200`).all<Raw>();
  return results.map(row);
}

export async function getCampaign(db: EmailDb, id: string): Promise<Campaign | null> {
  const r = await db.prepare(`SELECT c.*, s.queued, s.sending, s.sent, s.failed, s.skipped FROM email_campaigns c LEFT JOIN (${counted} WHERE campaign_id = ?1 GROUP BY campaign_id) s ON s.campaign_id = c.id WHERE c.id = ?1`).bind(id).first<Raw>();
  return r ? { ...row(r), content: JSON.parse(r.content!) } : null;
}

export async function createCampaign(db: EmailDb, draft: Draft, now = new Date()): Promise<string> {
  const id = crypto.randomUUID(); const at = now.toISOString();
  await db.prepare(`INSERT INTO email_campaigns (id, name, content, audience, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(id, draft.name, JSON.stringify(draft.content), JSON.stringify(draft.audience), at, at).run();
  return id;
}

const NOT_DRAFT = 'That campaign has already been sent. Duplicate it to make changes.';
export async function saveDraft(db: EmailDb, id: string, draft: Draft, now = new Date()): Promise<void> {
  const { meta } = await db.prepare(`UPDATE email_campaigns SET name = ?, content = ?, audience = ?, updated_at = ? WHERE id = ? AND status = 'draft'`).bind(draft.name, JSON.stringify(draft.content), JSON.stringify(draft.audience), now.toISOString(), id).run();
  if (!meta.changes) throw new EmailError(NOT_DRAFT);
}

export async function deleteDraft(db: EmailDb, id: string): Promise<void> {
  const { meta } = await db.prepare(`DELETE FROM email_campaigns WHERE id = ? AND status = 'draft'`).bind(id).run();
  if (!meta.changes) throw new EmailError(NOT_DRAFT);
}

/**
 * Freeze the draft and queue its recipients, in one transaction. Recipients
 * already on the suppression list are logged as skipped. Returns false when the
 * campaign was no longer a draft (a second click, another tab). `paused` starts
 * it waiting for a chosen batch, in the same write that starts it.
 */
export async function startCampaign(db: EmailDb, id: string, draft: Draft, recipients: QueuedRecipient[], provider: ProviderId, sender: string, { now = new Date(), paused = false }: { now?: Date; paused?: boolean } = {}): Promise<boolean> {
  const at = now.toISOString();
  const isDraft = `(SELECT status FROM email_campaigns WHERE id = ?1) = 'draft'`;
  const inserts: Stmt[] = [];
  for (let i = 0; i < recipients.length; i += 500) {
    const chunk = recipients.slice(i, i + 500).map(r => ({ e: r.email.toLowerCase(), u: r.userId, n: r.name, l: r.locale }));
    inserts.push(db.prepare(`INSERT OR IGNORE INTO email_sends (campaign_id, email, user_id, name, locale, status, error)
      SELECT ?1, j.value ->> '$.e', j.value ->> '$.u', j.value ->> '$.n', j.value ->> '$.l',
        CASE WHEN x.email IS NULL THEN 'queued' ELSE 'skipped' END, CASE WHEN x.email IS NULL THEN NULL ELSE 'On the suppression list (' || x.reason || ')' END
      FROM json_each(?2) j LEFT JOIN email_suppressions x ON x.email = j.value ->> '$.e' WHERE ${isDraft}`).bind(id, JSON.stringify(chunk)));
  }
  const results = await db.batch([
    ...inserts,
    db.prepare(`UPDATE email_campaigns SET status = 'sending', name = ?2, content = ?3, audience = ?4, provider = ?5, sender = ?6, total = (SELECT count(*) FROM email_sends WHERE campaign_id = ?1), started_at = ?7, updated_at = ?7, paused = ?8 WHERE id = ?1 AND status = 'draft'`)
      .bind(id, draft.name, JSON.stringify(draft.content), JSON.stringify(draft.audience), provider, sender, at, paused ? 1 : 0),
  ]);
  return (results.at(-1)?.meta?.changes ?? 0) > 0;
}

/**
 * Take up to `limit` queued recipients for this caller. Rows unsubscribed
 * since queueing are skipped first, and rows another call claimed and never
 * answered for are failed, never re-sent. A paused campaign gives out nobody
 * unless the founder asked for this batch (`whilePaused`).
 */
export async function claimBatch(db: EmailDb, id: string, limit: number, now = new Date(), whilePaused = false): Promise<QueuedRecipient[]> {
  const at = now.toISOString();
  const [, , claimed] = await db.batch([
    db.prepare(`UPDATE email_sends SET status = 'skipped', error = 'Unsubscribed before their turn' WHERE campaign_id = ? AND status = 'queued' AND email IN (SELECT email FROM email_suppressions)`).bind(id),
    staleSweep(db, id, now),
    db.prepare(`UPDATE email_sends SET status = 'sending', claimed_at = ?3 WHERE rowid IN (SELECT rowid FROM email_sends WHERE campaign_id = ?1 AND status = 'queued' ORDER BY rowid LIMIT ?2) AND EXISTS (SELECT 1 FROM email_campaigns WHERE id = ?1 AND status = 'sending' AND (paused = 0 OR ?4 = 1)) RETURNING email, user_id, name, locale`).bind(id, limit, at, whilePaused ? 1 : 0),
  ]);
  return ((claimed.results ?? []) as { email: string; user_id: string | null; name: string | null; locale: Locale }[]).map(r => ({ email: r.email, userId: r.user_id, name: r.name, locale: r.locale }));
}

export type Outcome = { email: string } & ({ status: 'sent'; messageId: string | null } | { status: 'failed'; error: string; bounced?: boolean } | { status: 'retry'; error?: string });

export async function recordOutcomes(db: EmailDb, id: string, outcomes: Outcome[], now = new Date()): Promise<void> {
  if (!outcomes.length) return;
  const at = now.toISOString();
  await db.batch(outcomes.flatMap(o => {
    // Back in the queue only while the campaign still sends; after Stop it is skipped.
    if (o.status === 'retry') return [db.prepare(`UPDATE email_sends SET status = CASE WHEN (SELECT status FROM email_campaigns WHERE id = ?1) = 'sending' THEN 'queued' ELSE 'skipped' END, error = CASE WHEN (SELECT status FROM email_campaigns WHERE id = ?1) = 'sending' THEN NULL ELSE 'Campaign canceled' END, claimed_at = NULL WHERE campaign_id = ?1 AND email = ?2 AND status = 'sending'`).bind(id, o.email)];
    if (o.status === 'sent') return [db.prepare(`UPDATE email_sends SET status = 'sent', message_id = ?, sent_at = ? WHERE campaign_id = ? AND email = ?`).bind(o.messageId, at, id, o.email)];
    const fail = db.prepare(`UPDATE email_sends SET status = 'failed', error = ? WHERE campaign_id = ? AND email = ?`).bind(o.error.slice(0, 500), id, o.email);
    return o.bounced ? [fail, db.prepare(`INSERT OR IGNORE INTO email_suppressions (email, reason, campaign_id, created_at) VALUES (?, 'bounced', ?, ?)`).bind(o.email, id, at)] : [fail];
  }));
}

// Rows claimed by a call that never answered (a closed tab) are failed, never resent.
const staleSweep = (db: EmailDb, id: string, now: Date) => db.prepare(`UPDATE email_sends SET status = 'failed', error = 'The send was interrupted; it may or may not have been delivered' WHERE campaign_id = ? AND status = 'sending' AND claimed_at < ?`).bind(id, new Date(now.getTime() - STALE_CLAIM_MS).toISOString());

/** Settle stale claims on a campaign nobody is draining any more (stopped, or sent). */
export async function sweepStale(db: EmailDb, id: string, now = new Date()): Promise<void> {
  await staleSweep(db, id, now).run();
}

/** Mark the campaign sent once nothing is left queued or in flight. */
export async function finishIfDone(db: EmailDb, id: string, now = new Date()): Promise<void> {
  await db.prepare(`UPDATE email_campaigns SET status = 'sent', finished_at = ?2, updated_at = ?2 WHERE id = ?1 AND status = 'sending' AND NOT EXISTS (SELECT 1 FROM email_sends WHERE campaign_id = ?1 AND status IN ('queued', 'sending'))`).bind(id, now.toISOString()).run();
}

/** Paused campaigns wait for the founder's next batch instead of sending on their own when opened. */
export async function setPaused(db: EmailDb, id: string, paused: boolean): Promise<void> {
  await db.prepare(`UPDATE email_campaigns SET paused = ? WHERE id = ? AND status = 'sending' AND paused <> ?`).bind(paused ? 1 : 0, id, paused ? 1 : 0).run();
}

/** Stop a send: recipients still queued are skipped. Emails already out stay out. */
export async function cancelCampaign(db: EmailDb, id: string, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await db.batch([
    db.prepare(`UPDATE email_sends SET status = 'skipped', error = 'Campaign canceled' WHERE campaign_id = ? AND status = 'queued'`).bind(id),
    db.prepare(`UPDATE email_campaigns SET status = 'canceled', finished_at = ?2, updated_at = ?2 WHERE id = ?1 AND status = 'sending'`).bind(id, at),
  ]);
}

export interface SendRow { email: string; locale: Locale; status: SendStatus; error: string | null; sentAt: string | null }

export async function listSends(db: EmailDb, id: string, status: SendStatus | null, limit = 200): Promise<SendRow[]> {
  const { results } = await (status
    ? db.prepare(`SELECT email, locale, status, error, sent_at FROM email_sends WHERE campaign_id = ? AND status = ? ORDER BY rowid LIMIT ?`).bind(id, status, limit)
    : db.prepare(`SELECT email, locale, status, error, sent_at FROM email_sends WHERE campaign_id = ? ORDER BY rowid LIMIT ?`).bind(id, limit)
  ).all<{ email: string; locale: Locale; status: SendStatus; error: string | null; sent_at: string | null }>();
  return results.map(r => ({ email: r.email, locale: r.locale, status: r.status, error: r.error, sentAt: r.sent_at }));
}

export async function suppressedSet(db: EmailDb): Promise<Set<string>> {
  const { results } = await db.prepare(`SELECT email FROM email_suppressions`).all<{ email: string }>();
  return new Set(results.map(r => r.email));
}

export async function listSuppressions(db: EmailDb, limit = 500): Promise<{ rows: Suppression[]; total: number }> {
  const [list, total] = await db.batch([
    db.prepare(`SELECT email, reason, campaign_id, created_at FROM email_suppressions ORDER BY created_at DESC LIMIT ?`).bind(limit),
    db.prepare(`SELECT count(*) AS n FROM email_suppressions`),
  ]);
  const rows = (list.results ?? []) as { email: string; reason: Suppression['reason']; campaign_id: string | null; created_at: string }[];
  return { rows: rows.map(r => ({ email: r.email, reason: r.reason, campaignId: r.campaign_id, createdAt: r.created_at })), total: Number((total.results?.[0] as { n: number } | undefined)?.n ?? 0) };
}

export async function suppress(db: EmailDb, email: string, reason: Suppression['reason'], campaignId: string | null, now = new Date()): Promise<void> {
  await db.prepare(`INSERT OR IGNORE INTO email_suppressions (email, reason, campaign_id, created_at) VALUES (?, ?, ?, ?)`).bind(email.trim().toLowerCase(), reason, campaignId, now.toISOString()).run();
}

export async function unsuppress(db: EmailDb, email: string): Promise<void> {
  await db.prepare(`DELETE FROM email_suppressions WHERE email = ?`).bind(email.trim().toLowerCase()).run();
}
