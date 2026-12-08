'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-fetch';
import { int } from '@/lib/ai-usage/format';
import { MetricSection } from '@/components/shared/metric-section';
import { MAX_LUCKY_NUMBER, vietnamTime, type LaunchStatus, type LuckyHolder, type PrizeResult } from '@/lib/admin/launch/shared';
import { button, date, field, secondary } from './shared';

async function launchApi<T>(path = '', body?: unknown): Promise<T> {
  const response = await apiFetch('/api/admin/launch' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data as T;
}

const MISSION: Record<string, string> = { log_meals: 'Log meals', invite_friends: 'Invite friends' };
const STATUSES = ['pending', 'completed', 'failed'];

/** The weekly lucky draw: who holds a number, granting the prize, and how the launch is going. */
export function GiveawayTab() {
  const [status, setStatus] = useState<LaunchStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [number, setNumber] = useState('');
  const [holders, setHolders] = useState<{ number: number; rows: LuckyHolder[] } | null>(null);
  const [lookupError, setLookupError] = useState(''); const [looking, setLooking] = useState(false);
  const [email, setEmail] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [granting, setGranting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusError('');
    try { setStatus((await launchApi<{ status: LaunchStatus }>()).status); } catch (e) { setStatusError((e as Error).message); }
  }, []);
  useEffect(() => { void loadStatus(); }, [loadStatus]);

  async function lookup(n: number) {
    setLooking(true); setLookupError('');
    try { setHolders({ number: n, rows: (await launchApi<{ holders: LuckyHolder[] }>(`?lucky=${n}`)).holders }); } catch (e) { setLookupError((e as Error).message); setHolders(null); } finally { setLooking(false); }
  }
  async function grant() {
    setGranting(true); setResult(null);
    try {
      const r = await launchApi<{ result: PrizeResult; ok: boolean; text: string }>('', { action: 'grant', email });
      setResult({ ok: r.ok, text: r.text }); setConfirming(false);
      void loadStatus(); if (holders) void lookup(holders.number);
    } catch (e) { setResult({ ok: false, text: (e as Error).message }); } finally { setGranting(false); }
  }
  const pick = (address: string) => { setEmail(address); setConfirming(false); setResult(null); document.getElementById('prize-email')?.focus(); };
  const count = (kind: string, s: string) => status?.missions.find(m => m.kind === kind && m.status === s)?.count ?? 0;
  const kinds = [...new Set(['log_meals', 'invite_friends', ...(status?.missions.map(m => m.kind) ?? [])])];

  return <div className="grid max-w-4xl gap-10">
    <MetricSection title="Launch status" error={statusError || null} retry={() => void loadStatus()} action={<button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => void loadStatus()}>Refresh</button>}>
      {!status ? <p className="text-sm text-muted-foreground">Loading…</p> : <div className="grid gap-6">
        <p className="text-sm">{status.startsAt ? (Date.parse(status.startsAt) <= Date.now() ? `Started ${vietnamTime(status.startsAt)}` : `Starts ${vietnamTime(status.startsAt)}`) : 'Not started'}{status.joinEndsAt && (Date.parse(status.joinEndsAt) <= Date.now() ? ` · joining closed ${vietnamTime(status.joinEndsAt)}` : ` · joining closes ${vietnamTime(status.joinEndsAt)}`)}<span className="text-xs text-muted-foreground"> · change it under Overview, Launch</span></p>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-4 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-[var(--console-faint)]">Enrolled</dt><dd className="tabular text-lg">{int(status.enrolled)}</dd><dd className="text-xs text-muted-foreground">{int(status.fromWaitlist)} from the waitlist</dd></div>
          <div><dt className="text-xs text-[var(--console-faint)]">Welcome emails waiting</dt><dd className="tabular text-lg">{int(status.welcomeWaiting)}</dd></div>
          <div><dt className="text-xs text-[var(--console-faint)]">Prizes granted</dt><dd className="tabular text-lg">{int(status.prizesGranted)}</dd><dd className="text-xs text-muted-foreground">{int(status.prizeEmailsWaiting)} prize email{status.prizeEmailsWaiting === 1 ? '' : 's'} waiting</dd></div>
          <div><dt className="text-xs text-[var(--console-faint)]">Waitlist bonus</dt><dd className="tabular text-lg">{int(status.waitlistBonusDays)} d</dd>{status.trialDays !== null && <dd className="text-xs text-muted-foreground">on top of the {status.trialDays}-day trial</dd>}</div>
        </dl>
        <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
          <thead><tr className="h-9 border-y border-border text-left text-xs text-[var(--console-faint)]"><th className="font-normal">Mission</th>{STATUSES.map(s => <th key={s} className="text-right font-normal capitalize">{s}</th>)}</tr></thead>
          <tbody>{kinds.map(k => <tr key={k} className="h-10 border-b border-border"><td>{MISSION[k] ?? k}</td>{STATUSES.map(s => <td key={s} className="text-right tabular">{int(count(k, s))}</td>)}</tr>)}</tbody>
        </table></div>
      </div>}
    </MetricSection>

    <MetricSection title="Who holds a lucky number">
      <form className="flex flex-wrap items-end gap-4" onSubmit={e => { e.preventDefault(); void lookup(Number(number)); }}>
        <label className="grid gap-2 text-sm">Lucky number<input className={field + ' w-36'} type="number" min={1} max={MAX_LUCKY_NUMBER} required value={number} onChange={e => setNumber(e.target.value)} placeholder={`1 to ${MAX_LUCKY_NUMBER}`} /></label>
        <button className={secondary + ' h-9'} disabled={looking}>{looking ? 'Looking…' : 'Look up'}</button>
      </form>
      {lookupError && <p role="alert" className="mt-4 text-sm text-foreground mark-bad">{lookupError}</p>}
      {holders && <div className="mt-4">
        <p className="mb-2 text-xs text-[var(--console-faint)]">{holders.rows.length === 0 ? `Nobody holds ${holders.number} yet.` : `${int(holders.rows.length)} account${holders.rows.length === 1 ? '' : 's'} hold ${holders.number}. Numbers repeat on purpose.`}</p>
        {holders.rows.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
          <thead><tr className="h-9 border-y border-border text-left text-xs text-[var(--console-faint)]"><th className="font-normal">Email</th><th className="font-normal">Name</th><th className="font-normal">Enrolled</th><th className="font-normal">From waitlist</th><th className="font-normal">Prize</th><th /></tr></thead>
          <tbody>{holders.rows.map(h => <tr key={h.userId} className="border-b border-border align-top">
            <td className="py-3 pr-4 break-all">{h.email ?? '—'}</td>
            <td className="py-3 pr-4">{h.name ?? '—'}</td>
            <td className="py-3 pr-4 text-muted-foreground">{date(h.enrolledAt)}</td>
            <td className="py-3 pr-4">{h.fromWaitlist ? 'Yes' : 'No'}</td>
            <td className="py-3 pr-4 text-xs">{h.prizeGrantedAt ? <span className="mark-good">Granted {date(h.prizeGrantedAt)}{h.prizeGrantedByEmail && ` by ${h.prizeGrantedByEmail}`}<br />{h.prizeEmailSentAt ? `Email sent ${date(h.prizeEmailSentAt)}` : 'Email not sent yet'}</span> : <span className="text-muted-foreground">Not granted</span>}</td>
            <td className="py-3 text-right">{!h.prizeGrantedAt && h.email && <button type="button" className={secondary} onClick={() => pick(h.email!)}>Grant prize…</button>}</td>
          </tr>)}</tbody>
        </table></div>}
      </div>}
    </MetricSection>

    <MetricSection title="Grant the prize">
      <form className="grid max-w-xl gap-4" onSubmit={e => { e.preventDefault(); setResult(null); setConfirming(true); }}>
        <label className="grid gap-2 text-sm">Winner’s email<input id="prize-email" className={field} type="email" required value={email} onChange={e => { setEmail(e.target.value); setConfirming(false); }} placeholder="name@example.com" /></label>
        <p className="text-xs text-muted-foreground">The prize is 30 days of Premium, added after any Premium they already have. Unfinished missions move back. Kallo sends the prize email within 15 minutes.</p>
        {!confirming ? <div><button className={button} disabled={granting}>Grant prize…</button></div>
          : <div className="grid gap-3 border-t border-border pt-4">
            <p className="text-sm font-medium">Give {email.trim().toLowerCase()} 30 days of Premium as the launch prize?</p>
            <div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={granting} onClick={() => void grant()}>{granting ? 'Granting…' : 'Confirm grant'}</button><button type="button" className={secondary + ' h-9'} disabled={granting} onClick={() => setConfirming(false)}>Cancel</button></div>
          </div>}
      </form>
      {result && <p role={result.ok ? 'status' : 'alert'} className={'mt-4 text-sm text-foreground ' + (result.ok ? 'mark-good' : 'mark-warn')}>{result.text}</p>}
    </MetricSection>
  </div>;
}
