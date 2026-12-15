import 'server-only';
import { SUPPORT_EMAIL } from './brand';
import { EmailError, type ProviderId } from './input';
import { postSes, sesCredentials } from './ses';

// Three ways out, picked per send on the /email page:
//  - ses:        Amazon SES, for campaigns. No low daily cap like Resend's free plan.
//  - resend:     for campaigns. Resend allows bulk mail. Sends from its own
//                subdomain so a campaign can never hurt sign-up mail.
//  - cloudflare: Kallo's existing sender (mail.kallo.fit), ready with no new
//                setup. Cloudflare Email Service is for transactional mail
//                only, so the page warns before using it for a campaign.

export interface Outgoing { to: string; subject: string; html: string; text: string; unsubscribeUrl: string }
// Nothing was sent on retry (429, throttled) or blocked (401/403: the key or
// the sending domain is wrong), so those go back in the queue; blocked also
// pauses the campaign. Any other failure, a network error included, may have
// gone out, so it is failed and never sent twice.
export type Result = { status: 'sent'; messageId: string | null } | { status: 'failed'; error: string; bounced?: boolean } | { status: 'retry'; error: string } | { status: 'blocked'; error: string };
const unsent = (status: number, error: string): Result => status === 429 ? { status: 'retry', error } : status === 401 || status === 403 ? { status: 'blocked', error } : { status: 'failed', error };
export interface ProviderInfo { id: ProviderId; label: string; from: string; configured: boolean; bulkAllowed: boolean; setup: string }

const CLOUDFLARE_ACCOUNT = '26f3d8cb79c027fa0cd34d6c9f152ab3';
const replyTo = () => process.env.EMAIL_REPLY_TO?.trim() || SUPPORT_EMAIL;
const FROM_VARS: Record<ProviderId, string> = { ses: 'SES_FROM', resend: 'RESEND_FROM', cloudflare: 'CLOUDFLARE_EMAIL_FROM' };
const fromFor = (id: ProviderId) => process.env[FROM_VARS[id]]?.trim() || 'Kallo <notifications@mail.kallo.fit>';

export function providers(): ProviderInfo[] {
  return [
    { id: 'ses', label: 'Amazon SES', from: fromFor('ses'), configured: sesCredentials() !== null, bulkAllowed: true, setup: 'Set the SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY secrets.' },
    { id: 'resend', label: 'Resend', from: fromFor('resend'), configured: Boolean(process.env.RESEND_API_KEY?.trim()), bulkAllowed: true, setup: 'Set the RESEND_API_KEY secret, and verify the sending domain in Resend.' },
    { id: 'cloudflare', label: 'Cloudflare Email', from: fromFor('cloudflare'), configured: Boolean(process.env.CLOUDFLARE_EMAIL_API_TOKEN?.trim()), bulkAllowed: false, setup: 'Set the CLOUDFLARE_EMAIL_API_TOKEN secret (Email Sending: Edit).' },
  ];
}

export function providerInfo(id: ProviderId): ProviderInfo {
  return providers().find(p => p.id === id)!;
}

/** Gmail and Yahoo require one-click unsubscribe headers for bulk senders (RFC 8058). */
const listHeaders = (url: string) => ({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });

/** Send each message on its own (they are personalized). Results keep input order. */
export async function sendAll(id: ProviderId, messages: Outgoing[], fetcher: typeof fetch = fetch): Promise<Result[]> {
  if (!messages.length) return [];
  switch (id) {
    case 'ses': return sesEach(messages, fetcher);
    case 'resend': return resendBatch(messages, fetcher);
    case 'cloudflare': return cloudflareEach(messages, fetcher);
  }
}

/** Run `one` over every message, a few at a time. Results keep input order. */
async function pool(messages: Outgoing[], width: number, one: (m: Outgoing) => Promise<Result>): Promise<Result[]> {
  const results: Result[] = new Array(messages.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, messages.length) }, async () => {
    while (next < messages.length) { const i = next++; results[i] = await one(messages[i]); }
  }));
  return results;
}

// After a 422 nothing in the batch was sent. Split it in halves and send each
// half as its own batch, one call at a time under Resend's rate limit, until
// the rejected addresses stand alone. A 429 or the call cap puts whatever is
// left back in the queue for the next round; a 401/403 refuses the rest.
const ISOLATE_CALLS = 20;      // with the first call, well under the 50 subrequests a Worker may make
const ISOLATE_GAP_MS = 600;    // Resend allows about 2 requests a second
async function isolate(indexes: number[], messages: Outgoing[], sendBatch: (m: Outgoing[]) => Promise<Response>, wait = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<Result[]> {
  const results: Result[] = new Array(messages.length);
  const groups = [indexes.slice(0, Math.ceil(indexes.length / 2)), indexes.slice(Math.ceil(indexes.length / 2))];
  let calls = 0;
  let stop: Result | null = null;
  while (groups.length) {
    const group = groups.shift()!;
    if (stop || calls >= ISOLATE_CALLS) { for (const i of group) results[i] = stop ?? { status: 'retry', error: 'Resend rejected part of this batch; the rest is checked next round' }; continue; }
    await wait(ISOLATE_GAP_MS);
    calls++;
    let r: Response;
    try { r = await sendBatch(group.map(i => messages[i])); }
    catch (e) { const error = `Could not reach Resend: ${e instanceof Error ? e.message : String(e)}`; for (const i of group) results[i] = { status: 'failed', error }; continue; }
    const b = await r.json().catch(() => null) as { data?: { id?: string }[]; message?: string } | null;
    if (r.ok) { group.forEach((i, k) => { results[i] = { status: 'sent', messageId: b?.data?.[k]?.id ?? null }; }); continue; }
    const result = unsent(r.status, `Resend ${r.status}: ${b?.message ?? 'no error body'}`);
    if (r.status === 422 && group.length > 1) { const half = Math.ceil(group.length / 2); groups.unshift(group.slice(0, half), group.slice(half)); continue; }
    if (result.status === 'retry' || result.status === 'blocked') stop = result;
    for (const i of group) results[i] = result;
  }
  return results;
}

async function resendBatch(messages: Outgoing[], fetcher: typeof fetch): Promise<Result[]> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) throw new EmailError('Resend is not set up.');
  const from = fromFor('resend');
  const payload = (m: Outgoing) => ({ from, to: [m.to], reply_to: replyTo(), subject: m.subject, html: m.html, text: m.text, headers: listHeaders(m.unsubscribeUrl) });
  const post = (path: string, body: unknown) => fetcher(`https://api.resend.com${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // One call carries up to 100 different emails.
  let response: Response;
  try {
    response = await post('/emails/batch', messages.map(payload));
  } catch (e) {
    // Resend may have accepted the batch before the connection dropped.
    const error = `Could not reach Resend: ${e instanceof Error ? e.message : String(e)}`;
    return messages.map((): Result => ({ status: 'failed', error }));
  }
  const body = await response.json().catch(() => null) as { data?: { id?: string }[]; message?: string } | null;
  if (response.status === 422 && messages.length > 1) return isolate(messages.map((m, i) => i), messages, m => post('/emails/batch', m.map(payload)));
  if (!response.ok) {
    const result = unsent(response.status, `Resend ${response.status}: ${body?.message ?? 'no error body'}`);
    return messages.map(() => result);
  }
  return messages.map((_, i): Result => ({ status: 'sent', messageId: body?.data?.[i]?.id ?? null }));
}

// SES says most refusals with HTTP 400, so its error name decides. Over a rate or
// daily limit nothing was sent and the email waits; a paused account, an unverified
// sender or an account still in the SES sandbox refuses everyone, so the campaign stops.
const SES_WAIT = new Set(['TooManyRequestsException', 'LimitExceededException', 'ThrottlingException']);
const SES_STOP = new Set(['SendingPausedException', 'AccountSuspendedException', 'MailFromDomainNotVerifiedException']);
async function sesEach(messages: Outgoing[], fetcher: typeof fetch): Promise<Result[]> {
  const credentials = sesCredentials();
  if (!credentials) throw new EmailError('Amazon SES is not set up.');
  const from = fromFor('ses');
  return pool(messages, 5, async (m): Promise<Result> => {
    try {
      const reply = await postSes(credentials, { from, to: m.to, replyTo: replyTo(), subject: m.subject, html: m.html, text: m.text, headers: listHeaders(m.unsubscribeUrl) }, fetcher);
      if (reply.ok) return { status: 'sent', messageId: reply.messageId };
      const stop = SES_STOP.has(reply.type) || (reply.type === 'MessageRejected' && /not verified/i.test(reply.message));
      return unsent(SES_WAIT.has(reply.type) ? 429 : stop ? 403 : reply.status, `Amazon SES ${reply.status}: ${reply.type}: ${reply.message}`);
    } catch (e) {
      return { status: 'failed', error: `Could not reach Amazon SES: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}

async function cloudflareEach(messages: Outgoing[], fetcher: typeof fetch): Promise<Result[]> {
  const token = process.env.CLOUDFLARE_EMAIL_API_TOKEN?.trim();
  if (!token) throw new EmailError('Cloudflare Email is not set up.');
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || CLOUDFLARE_ACCOUNT;
  const from = fromFor('cloudflare');
  const one = async (m: Outgoing): Promise<Result> => {
    try {
      const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/email/sending/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [m.to], reply_to: replyTo(), subject: m.subject, html: m.html, text: m.text, headers: listHeaders(m.unsubscribeUrl) }),
      });
      const body = await response.json().catch(() => null) as { success?: boolean; errors?: { code: number; message: string }[]; result?: { message_id?: string | null; permanent_bounces?: string[] | null; suppressed_recipients?: string[] | null } } | null;
      if (!response.ok || !body?.success) return unsent(response.status, `Cloudflare ${response.status}: ${body?.errors?.map(e => `${e.code} ${e.message}`).join('; ') || 'no error body'}`);
      // Both come back as HTTP 200. Only a permanent bounce joins our list;
      // Cloudflare's own suppressions can be temporary (soft bounces expire).
      if (body.result?.permanent_bounces?.length) return { status: 'failed', error: 'The receiving server refused this address', bounced: true };
      if (body.result?.suppressed_recipients?.length) return { status: 'failed', error: 'The address is on Cloudflare’s suppression list for now' };
      return { status: 'sent', messageId: body.result?.message_id ?? null };
    } catch (e) {
      return { status: 'failed', error: `Could not reach Cloudflare: ${e instanceof Error ? e.message : String(e)}` };
    }
  };
  // Cloudflare answers only after trying the recipient's server (1-3 s), so a few at a time.
  return pool(messages, 5, one);
}
