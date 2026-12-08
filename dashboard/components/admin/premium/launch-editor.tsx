'use client';
import { useState } from 'react';
import { LAUNCH_MISSING, type LaunchSettings } from '@/lib/admin/launch/shared';
import { api, button, field, secondary, date } from './shared';

const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** When the launch engine starts, the last moment to join, and the extra Premium days waitlist signups get. */
export function LaunchEditor({ launch, trialDays, onSaved }: { launch: LaunchSettings | null; trialDays: number; onSaved: () => void }) {
  const [startsAt, setStartsAt] = useState(toLocal(launch?.startsAt ?? null));
  const [joinEndsAt, setJoinEndsAt] = useState(toLocal(launch?.joinEndsAt ?? null));
  const [bonus, setBonus] = useState(launch?.waitlistBonusDays ?? 0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!launch) return <p className="text-sm text-muted-foreground">{LAUNCH_MISSING} Launch settings appear here once Kallo’s launch migration is applied.</p>;
  const started = Boolean(launch.startsAt && Date.parse(launch.startsAt) <= Date.now());
  async function save(when: 'now' | string | null) {
    setBusy(true); setError('');
    try { await api('', { action: 'launch', input: { startsAt: when, joinEndsAt: joinEndsAt ? new Date(joinEndsAt).toISOString() : null, waitlistBonusDays: bonus, reason } }); onSaved(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const when = startsAt ? new Date(startsAt).toISOString() : null;
    if (started && !when && !window.confirm('Clear the start time? Missions, rewards and launch emails stop for everyone, including people already in. To end the campaign, set the last join date instead.')) return;
    void save(when);
  }
  function startNow(e: React.MouseEvent<HTMLButtonElement>) {
    const form = e.currentTarget.form;
    if (form && !form.reportValidity()) return;
    if (!window.confirm('Start the launch now? Kallo’s launch engine picks it up on its next run, within 15 minutes.')) return;
    void save('now');
  }
  return <form onSubmit={submit} className="grid gap-4">
    <p className="text-sm">{launch.startsAt ? (started ? `Launch started ${date(launch.startsAt)}.` : `Launch starts ${date(launch.startsAt)}.`) : 'Launch not started. Kallo’s launch engine does nothing until a start time passes.'}</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-2 text-sm text-muted-foreground">Starts at (your time)<input className={field} type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} /></label>
      <label className="grid gap-2 text-sm text-muted-foreground">Last join date (your time)<input className={field} type="datetime-local" value={joinEndsAt} onChange={e => setJoinEndsAt(e.target.value)} /></label>
      <label className="grid gap-2 text-sm text-muted-foreground">Extra Premium days for the waitlist<input className={field} type="number" min="0" max="365" required value={bonus} onChange={e => setBonus(Number(e.target.value))} /></label>
    </div>
    <label className="grid gap-2 text-sm text-muted-foreground">Reason<input className={field} required minLength={3} maxLength={300} placeholder="Why are you changing the launch?" value={reason} onChange={e => setReason(e.target.value)} /></label>
    <p className="text-xs leading-5 text-muted-foreground">Accounts activated after the last join date get no lucky number or missions. People already in keep theirs and finish. Leave it empty for no last date.</p>
    <p className="text-xs leading-5 text-muted-foreground">The trial is the welcome offer above ({trialDays} days). Waitlist signups get the extra days on top; 0 means none. Changes are recorded in Activity and can be undone.</p>
    {error && <p role="alert" className="text-sm text-foreground mark-bad">{error}</p>}
    <div className="flex flex-wrap gap-3">
      <button className={button} disabled={busy}>{busy ? 'Saving…' : 'Save launch settings'}</button>
      {!started && <button type="button" className={secondary + ' h-9'} disabled={busy} onClick={startNow}>Start launch now…</button>}
    </div>
  </form>;
}
