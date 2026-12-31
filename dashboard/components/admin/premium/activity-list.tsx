'use client';
import { int } from '@/lib/ai-usage/format';
import { useState } from 'react';
import { api, date, secondary, button, field, type Activity } from './shared';

export function ActivityList({ rows, onSaved }: { rows: Activity[]; onSaved: () => void }) {
  const [undo, setUndo] = useState<string | null>(null);
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function apply(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('', { action: 'undo', input: { id: undo, reason } }); setUndo(null); setReason(''); onSaved(); }
    catch(e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (!rows.length) return <p className="py-6 text-sm text-muted-foreground">No admin actions yet. Changes to the welcome offer and Premium grants will appear here.</p>;
  return <div className="divide-y divide-[var(--console-rule)]">{rows.map(row => <div className="py-4" key={row.id}>
    <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 break-words"><p className="text-sm font-medium capitalize">{row.details?.launch ? 'Launch settings' : `${row.action}${row.details?.length?.unit === 'lifetime' ? ' · lifetime' : ''} · ${row.scope} · ${int(row.userCount)} accounts`}</p><p className="mt-1 text-sm">{row.reason || 'No reason recorded'}</p><p className="mt-2 text-xs text-muted-foreground">{date(row.createdAt)} · {row.adminEmail}</p></div>{row.undoneAt ? <span className="text-xs text-muted-foreground">Undone</span> : row.action !== 'undo' && <button className={secondary} onClick={() => { setUndo(row.id); setReason(''); setError(''); }}>Undo</button>}</div>
    {undo === row.id && <form onSubmit={apply} className="mt-4 grid gap-4"><p className="text-xs text-muted-foreground">{row.details?.launch ? 'Put the launch settings back to how they were before this change. If a later launch change is still in force, undo that one first.' : 'Restore the accounts to how they were before this action. If a later action changed any of the same accounts, undo that one first.'}</p><label className="sr-only" htmlFor="undo-reason">Reason for undo</label><input id="undo-reason" className={field} required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason for undo" />{error && <p role="alert" className="text-sm text-foreground mark-bad">{error}</p>}<div className="flex flex-wrap gap-2"><button className={button} disabled={busy}>{busy ? 'Undoing…' : 'Confirm undo'}</button><button type="button" className={secondary} disabled={busy} onClick={() => setUndo(null)}>Cancel</button></div></form>}
  </div>)}</div>;
}
