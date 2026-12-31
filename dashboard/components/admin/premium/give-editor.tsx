'use client';
import { useEffect, useState } from 'react';
import { int } from '@/lib/ai-usage/format';
import { TextTabs } from '@/components/shared/text-tabs';
import { PeoplePicker } from './people-picker';
import { api, field, button, secondary, date, isLifetime, planLabel, type Account } from './shared';

const DAY = 86400000;
const PRESETS = ['7', '14', '30'];
const LENGTHS = [...PRESETS.map(d => ({ value: d, label: `${d} days` })), { value: 'lifetime', label: 'Lifetime' }, { value: 'days', label: 'Other length' }, { value: 'until', label: 'Until a date' }];
const people = (n: number) => `${int(n)} ${n === 1 ? 'person' : 'people'}`;

type Length = { unit: 'days'; days: number } | { unit: 'until'; until: string } | { unit: 'lifetime' };

/** What a give does to one picked account, or `changes: false` with the reason nothing happens. */
function giveOutcome(a: Account, length: Length, replace: boolean): { changes: boolean; text: string } {
  if (isLifetime(a) && (length.unit === 'lifetime' || !replace)) return { changes: false, text: 'Already lifetime, no change' };
  if (length.unit === 'lifetime') return { changes: true, text: 'Lifetime Premium' };
  const left = a.freeUntil && !replace ? Date.parse(a.freeUntil) : 0;
  const end = length.unit === 'until' ? Date.parse(`${length.until}T23:59:59.999Z`) : Math.max(Date.now(), left) + length.days * DAY;
  if (!Number.isFinite(end)) return { changes: true, text: '…' };
  if (left >= end) return { changes: false, text: 'Already has longer, no change' };
  return { changes: true, text: `Premium until ${date(new Date(end).toISOString())}` };
}

/** Give or end free Premium. Picked people show what each will get; groups show a live count and ask once more. */
export function GiveEditor({ onSaved, onShowActivity }: { onSaved: () => void; onShowActivity: () => void }) {
  const [action, setAction] = useState('give');
  const [kind, setKind] = useState('users');
  const [picked, setPicked] = useState<Account[]>([]);
  const [plan, setPlan] = useState('free'); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [choice, setChoice] = useState('14'); const [days, setDays] = useState('60'); const [until, setUntil] = useState('');
  const [replaceTime, setReplaceTime] = useState(false);
  const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(''); const [confirming, setConfirming] = useState(false);
  const [counted, setCounted] = useState<{ key: string; accounts: number } | null>(null);
  const [result, setResult] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');

  const giving = action === 'give';
  // Lifetime goes only to picked people, so a group falls back to the default length.
  const lengthChoice = choice === 'lifetime' && kind !== 'users' ? '14' : choice;
  const length: Length = lengthChoice === 'lifetime' ? { unit: 'lifetime' } : lengthChoice === 'until' ? { unit: 'until', until } : { unit: 'days', days: Number(lengthChoice === 'days' ? days : lengthChoice) };
  // Only worth asking when someone chosen may already have free time.
  const canReplace = giving && length.unit !== 'lifetime' && (kind === 'users' ? picked.some(a => a.plan === 'complimentary') : kind === 'everyone' || plan !== 'free');
  const replace = canReplace && replaceTime;
  const outcomes = picked.map(account => ({ account, ...(giving ? giveOutcome(account, length, replace) : { changes: account.plan === 'complimentary', text: account.plan === 'complimentary' ? 'Free plan' : 'No free Premium to end' }) }));

  const bulk = kind === 'group' ? { kind, plan: giving ? plan : 'complimentary', joinedFrom: from || undefined, joinedTo: to || undefined } : { kind: 'everyone' };
  const key = kind === 'users' ? '' : JSON.stringify({ who: bulk, operation: action });
  const [recount, setRecount] = useState(0);
  useEffect(() => {
    setCounted(null); setError('');
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      api<{ accounts: number }>('', { action: 'preview', input: JSON.parse(key) })
        .then(r => { if (live) setCounted({ key, accounts: r.accounts }); })
        .catch(e => { if (live) setError((e as Error).message); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key, recount]);

  const changed = outcomes.filter(o => o.changes);
  // A count only stands for the exact group it was read for.
  const reach = kind === 'users' ? changed.length : counted?.key === key ? counted.accounts : null;
  const word = giving ? 'EVERYONE' : 'END';
  const what = length.unit === 'lifetime' ? 'lifetime Premium' : length.unit === 'until' ? `Premium${until && ` until ${until}`}` : `${length.days || '…'} ${length.days === 1 ? 'day' : 'days'} of Premium`;
  const label = (giving ? `Give ${what}` : 'End free Premium') + (reach ? ` ${giving ? 'to' : 'for'} ${people(reach)}` : '');

  /** Any edit withdraws a pending confirmation and the last result. */
  function edit(change: () => void) { change(); setConfirming(false); setConfirm(''); setResult(''); setError(''); }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reach) return;
    if (kind === 'group' && !confirming) { setConfirming(true); return; }
    setBusy(true); setError('');
    const who = kind === 'users' ? { kind, userIds: changed.map(o => o.account.id) } : bulk;
    try {
      const { userCount } = await api<{ userCount: number }>('', { action, input: { who, reason, confirm, ...(giving && { length, mode: replace ? 'restart' : 'extend' }) } });
      setResult(`${giving ? `Gave ${what} to` : 'Ended free Premium for'} ${people(userCount)}.${userCount < reach ? ` ${people(reach - userCount)} skipped because the account changed in the meantime.` : ''}`);
      setPicked([]); setReason(''); setConfirm(''); setConfirming(false); setReplaceTime(false); setRecount(n => n + 1);
      onSaved();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const today = new Date().toISOString().slice(0, 10), lastDay = new Date(Date.now() + 365 * DAY).toISOString().slice(0, 10);

  // Locked while saving: the reset afterwards must never wipe an edit made in the meantime.
  return <form onSubmit={submit}><fieldset disabled={busy} className="grid min-w-0 gap-8">
    <div className="grid gap-2"><p className="text-sm">What</p><TextTabs label="What" value={action} onChange={v => edit(() => setAction(v))} items={[{ value: 'give', label: 'Give free Premium' }, { value: 'end', label: 'End free Premium' }]} /></div>

    <div className="grid gap-3">
      <div className="grid gap-2"><p className="text-sm">Who</p><TextTabs label="Who" value={kind} onChange={v => edit(() => setKind(v))} items={[{ value: 'users', label: 'People I pick' }, { value: 'group', label: 'A group' }, { value: 'everyone', label: 'Everyone not paying' }]} /></div>
      {kind === 'users' && <>
        <PeoplePicker picked={picked} onPick={a => edit(() => setPicked([...picked, a]))} />
        {picked.length > 0 && <ul className="divide-y divide-border border-y border-border">{outcomes.map(({ account: a, changes, text }) => <li key={a.id} className="flex items-center gap-4 py-3 text-sm">
          <span className="grid min-w-0 flex-1 gap-1 sm:flex sm:items-center sm:justify-between sm:gap-4"><span className="min-w-0"><span className="block truncate">{a.name || a.email}</span>{a.name && <span className="block truncate text-xs text-muted-foreground">{a.email}</span>}</span>
          <span className="shrink-0 text-xs text-muted-foreground sm:text-right"><span className="block">Now: {planLabel(a)}</span><span className={changes ? 'block text-foreground' : 'block'}>{changes ? `After: ${text}` : text}</span></span></span>
          <button type="button" className={secondary} aria-label={`Remove ${a.email}`} onClick={() => edit(() => setPicked(picked.filter(p => p.id !== a.id)))}>Remove</button>
        </li>)}</ul>}
      </>}
      {kind === 'group' && <>
        {giving && <TextTabs label="Plan" value={plan} onChange={v => edit(() => setPlan(v))} items={[{ value: 'free', label: 'On the free plan' }, { value: 'complimentary', label: 'On free Premium' }, { value: 'not_paying', label: 'Both' }]} />}
        <div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-2 text-sm">Joined from (optional)<input type="date" className={field} value={from} onChange={e => edit(() => setFrom(e.target.value))} /></label><label className="grid gap-2 text-sm">Joined up to (optional)<input type="date" className={field} value={to} onChange={e => edit(() => setTo(e.target.value))} /></label></div>
      </>}
      {kind !== 'users' && <p aria-live="polite" className="text-sm">{reach === null ? <span className="text-muted-foreground">{error ? 'Could not count them.' : 'Counting…'}</span> : <>{people(reach)} <span className="text-muted-foreground">right now. Paying and lifetime accounts are left out.</span></>}</p>}
    </div>

    {giving && <div className="grid gap-3">
      <div className="grid gap-2"><p className="text-sm">How long</p><TextTabs label="How long" value={lengthChoice} onChange={v => edit(() => setChoice(v))} items={kind === 'users' ? LENGTHS : LENGTHS.filter(l => l.value !== 'lifetime')} /></div>
      {lengthChoice === 'days' && <label className="flex items-center gap-2 text-sm"><input type="number" aria-label="Days" className={field + ' max-w-28'} min={1} max={365} required value={days} onChange={e => edit(() => setDays(e.target.value))} />days</label>}
      {lengthChoice === 'until' && <label className="grid max-w-56 gap-2 text-sm">Last day (UTC)<input type="date" className={field} required min={today} max={lastDay} value={until} onChange={e => edit(() => setUntil(e.target.value))} /></label>}
      {canReplace && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 shrink-0 accent-[var(--console-blue)]" checked={replaceTime} onChange={e => edit(() => setReplaceTime(e.target.checked))} />Replace the free time they have left instead of keeping it</label>}
    </div>}

    <label className="grid gap-2 text-sm">Reason<input className={field} required minLength={3} maxLength={300} value={reason} onChange={e => edit(() => setReason(e.target.value))} placeholder="Shown in Activity, for example: beta tester" /></label>

    <div className="grid gap-4">
      {kind === 'everyone' && Boolean(reach) && <label className="grid max-w-56 gap-2 text-sm">Type {word} to confirm<input className={field} value={confirm} autoComplete="off" onChange={e => setConfirm(e.target.value)} /></label>}
      {confirming && <p className="text-sm font-medium">This changes {people(reach ?? 0)}. Go ahead?</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button className={button} disabled={busy || !reach || (kind === 'everyone' && confirm !== word)}>{busy ? 'Saving…' : confirming ? `Yes, ${label[0].toLowerCase()}${label.slice(1)}` : label}</button>
        {confirming && <button type="button" className={secondary + ' h-9'} disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>}
      </div>
      {error && <p role="alert" className="text-sm text-foreground mark-bad">{error}</p>}
      {result && <p role="status" className="text-sm text-foreground mark-good">{result} <button type="button" className="underline" onClick={onShowActivity}>Undo it from Activity</button></p>}
    </div>
  </fieldset></form>;
}
