'use client';
import { useEffect, useState } from 'react';
import { field, secondary } from '@/components/admin/premium/shared';
import type { AudienceInput } from '@/lib/email/input';
import { SQL_PRESETS } from '@/lib/email/sql-presets';
import type { SavedAudience } from '@/lib/email/saved-audiences';
import { emailApi } from './api';

type Sql = Extract<AudienceInput, { kind: 'sql' }>;
type Source = { kind: 'preset' | 'saved'; id: string; name: string; sql: string; hint?: string };

/** The founder's own SELECT, started from a preset or a saved audience. */
export function SqlAudience({ value, onChange, onRun, running }: { value: Sql; onChange: (a: AudienceInput) => void; onRun: () => void; running: boolean }) {
  const [saved, setSaved] = useState<SavedAudience[] | null>(null);
  const [source, setSource] = useState<Source | null>(() => {
    const p = SQL_PRESETS.find(x => x.label === value.label);
    return p ? { kind: 'preset', id: p.id, name: p.label, sql: p.sql, hint: p.hint } : null;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');

  useEffect(() => {
    let live = true;
    emailApi<{ audiences: SavedAudience[] }>('?audiences=1').then(r => {
      if (!live) return;
      setSaved(r.audiences);
      const match = r.audiences.find(a => a.name === value.label);
      if (match && !source) setSource({ kind: 'saved', id: match.id, name: match.name, sql: match.sql });
    }, e => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, []);

  const set = (sql: string, from = source) => onChange({ kind: 'sql', sql, ...(from && sql.trim() === from.sql.trim() ? { label: from.name } : {}) });
  function pick(choice: string) {
    const [kind, id] = choice.split(':');
    const next: Source | null = kind === 'preset'
      ? (p => p && { kind: 'preset' as const, id: p.id, name: p.label, sql: p.sql, hint: p.hint })(SQL_PRESETS.find(x => x.id === id)) ?? null
      : (a => a && { kind: 'saved' as const, id: a.id, name: a.name, sql: a.sql })(saved?.find(x => x.id === id)) ?? null;
    if (!next) return;
    if (value.sql.trim() && value.sql.trim() !== source?.sql.trim() && !window.confirm('Replace the query you wrote?')) return;
    setSource(next); setNotice(''); set(next.sql, next);
  }
  async function act(fn: () => Promise<string>) {
    setBusy(true); setError(''); setNotice('');
    try { setNotice(await fn()); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const store = async (id: string | null, name: string, sql: string) => {
    const { audience } = await emailApi<{ audience: SavedAudience }>('', { action: 'audience-save', id, name, sql });
    setSaved(list => [...(list ?? []).filter(a => a.id !== audience.id), audience].sort((a, b) => a.name.localeCompare(b.name)));
    const next: Source = { kind: 'saved', id: audience.id, name: audience.name, sql: audience.sql };
    setSource(next); set(value.sql, next);
    return audience;
  };
  const saveNew = () => { const name = window.prompt('Name this audience', source?.name ?? '')?.trim(); if (name) void act(async () => `Saved as “${(await store(null, name, value.sql)).name}”.`); };
  const saveChanges = () => source && void act(async () => `Saved changes to “${(await store(source.id, source.name, value.sql)).name}”.`);
  const rename = () => { if (!source) return; const name = window.prompt('New name', source.name)?.trim(); if (name && name !== source.name) void act(async () => `Renamed to “${(await store(source.id, name, source.sql)).name}”.`); };
  const remove = () => {
    if (!source || !window.confirm(`Delete the saved audience “${source.name}”? Campaigns already using it keep their query.`)) return;
    void act(async () => {
      await emailApi('', { action: 'audience-delete', id: source.id });
      setSaved(list => (list ?? []).filter(a => a.id !== source.id)); setSource(null); set(value.sql, null);
      return `Deleted “${source.name}”.`;
    });
  };
  const isSaved = source?.kind === 'saved';
  const changed = Boolean(source && value.sql.trim() !== source.sql.trim());

  return <div className="grid gap-3">
    <label className="grid gap-2 text-sm">Start from
      <select className={field} value={source ? `${source.kind}:${source.id}` : ''} onChange={e => pick(e.target.value)}>
        <option value="" disabled>Pick a preset or a saved audience…</option>
        <optgroup label="Presets">{SQL_PRESETS.map(p => <option key={p.id} value={`preset:${p.id}`}>{p.label}</option>)}</optgroup>
        {saved && saved.length > 0 && <optgroup label="Saved">{saved.map(a => <option key={a.id} value={`saved:${a.id}`}>{a.name}</option>)}</optgroup>}
      </select>
    </label>
    {source?.hint && <p className="text-xs text-muted-foreground">{source.hint}</p>}
    <label className="grid gap-2 text-sm">Query
      <textarea className="min-h-[220px] w-full rounded-[5px] border border-input bg-transparent p-3 font-mono text-xs leading-5 outline-none focus:border-[var(--console-accent)]" spellCheck={false} value={value.sql} onChange={e => set(e.target.value)} placeholder="SELECT email, locale, name, user_id FROM …" />
    </label>
    <p className="text-xs text-[var(--console-faint)]">Return a column named email. Optional: locale (en or vi; anything else gets English), name and user_id. It runs read-only and stops after 15 seconds.{changed && source && ` Edited from “${source.name}”.`}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={secondary} disabled={running || !value.sql.trim()} onClick={onRun}>{running ? 'Running…' : 'Run query'}</button>
      <button type="button" className={secondary} disabled={busy || !value.sql.trim()} onClick={saveNew}>Save as new…</button>
      {isSaved && <button type="button" className={secondary} disabled={busy || !changed} onClick={saveChanges}>Save changes</button>}
      {isSaved && <button type="button" className={secondary} disabled={busy} onClick={rename}>Rename…</button>}
      {isSaved && <button type="button" className={secondary} disabled={busy} onClick={remove}>Delete</button>}
    </div>
    {error && <p role="alert" className="text-sm text-foreground mark-bad">{error}</p>}
    {notice && <p role="status" className="text-sm text-foreground mark-good">{notice}</p>}
  </div>;
}
