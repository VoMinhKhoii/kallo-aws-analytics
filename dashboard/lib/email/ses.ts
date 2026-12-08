import 'server-only';
import { createHash, createHmac } from 'node:crypto';

// Amazon SES v2 over plain fetch: the AWS SDK is too big for this Worker, and
// one signed POST is all it needs. The same signing is in Kallo's
// lib/infra/email/ses-client.ts.

export interface SesCredentials { accessKeyId: string; secretAccessKey: string; region: string }

export function sesCredentials(): SesCredentials | null {
  const accessKeyId = process.env.SES_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.SES_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return null;
  return { accessKeyId, secretAccessKey, region: process.env.SES_REGION?.trim() || 'ap-southeast-1' };
}

const PATH = '/v2/email/outbound-emails';
const sha256 = (data: string) => createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data, 'utf8').digest();

function signedHeaders({ accessKeyId, secretAccessKey, region }: SesCredentials, host: string, body: string, now: Date): Record<string, string> {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const names = 'content-type;host;x-amz-date';
  const request = ['POST', PATH, '', `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`, names, sha256(body)].join('\n');
  const scope = `${day}/${region}/ses/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), 'ses'), 'aws4_request');
  const signature = hmac(key, ['AWS4-HMAC-SHA256', amzDate, scope, sha256(request)].join('\n')).toString('hex');
  return { 'Content-Type': 'application/json', 'X-Amz-Date': amzDate, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names}, Signature=${signature}` };
}

export interface SesEmail { from: string; to: string; replyTo: string; subject: string; html: string; text: string; headers: Record<string, string> }
export type SesReply = { ok: true; messageId: string | null } | { ok: false; status: number; type: string; message: string };

export async function postSes(credentials: SesCredentials, email: SesEmail, fetcher: typeof fetch): Promise<SesReply> {
  const host = `email.${credentials.region}.amazonaws.com`;
  const utf8 = (Data: string) => ({ Data, Charset: 'UTF-8' });
  const body = JSON.stringify({
    FromEmailAddress: email.from,
    Destination: { ToAddresses: [email.to] },
    ReplyToAddresses: [email.replyTo],
    Content: { Simple: { Subject: utf8(email.subject), Body: { Html: utf8(email.html), Text: utf8(email.text) }, Headers: Object.entries(email.headers).map(([Name, Value]) => ({ Name, Value })) } },
  });
  const response = await fetcher(`https://${host}${PATH}`, { method: 'POST', headers: signedHeaders(credentials, host, body, new Date()), body });
  const reply = await response.json().catch(() => null) as { MessageId?: string; message?: string; Message?: string } | null;
  if (response.ok) return { ok: true, messageId: reply?.MessageId ?? null };
  return { ok: false, status: response.status, type: response.headers.get('x-amzn-errortype')?.split(':')[0] ?? 'UnknownError', message: reply?.message ?? reply?.Message ?? 'no error body' };
}
