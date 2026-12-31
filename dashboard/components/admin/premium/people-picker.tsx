'use client';
import { useEffect, useId, useState } from 'react';
import { api, field, planLabel, type Account } from './shared';

/** Type to search, then click or press Enter to add someone. Paying accounts show but cannot be picked. */
export function PeoplePicker({ picked, onPick }: { picked: Account[]; onPick: (account: Account) => void }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ term: string; rows: Account[] } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const term = query.trim();
  const rows = found?.term === term ? found.rows : null;
  const blocked = (a: Account) => a.plan === 'paying' || picked.some(p => p.id === a.id);

  useEffect(() => {
    setFound(null); setError(''); setActive(-1);
    if (term.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      api<Account[]>('?search=' + encodeURIComponent(term))
        .then(next => { if (live) { setFound({ term, rows: next }); setActive(next.findIndex(a => !blocked(a))); } })
        .catch(e => { if (live) setError((e as Error).message); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
    // Search again only when the words change, not when someone is picked.
  }, [term]);

  function pick(account: Account) {
    if (blocked(account)) return;
    onPick(account); setQuery(''); setOpen(false);
  }
  function move(step: 1 | -1) {
    if (!rows) return;
    let next = active + step;
    while (rows[next] && blocked(rows[next])) next += step;
    if (rows[next]) setActive(next);
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); if (open && rows?.[active]) pick(rows[active]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape') setOpen(false);
  }
  const showing = open && term.length >= 2;
  return <div className="relative">
    <input className={field} role="combobox" aria-label="Add a person" aria-autocomplete="list" aria-expanded={showing} aria-controls={id} aria-activedescendant={showing && rows?.[active] ? `${id}-${active}` : undefined}
      autoComplete="off" maxLength={100} placeholder="Type a name, email or handle" value={query}
      onChange={e => { setQuery(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
    {/* A press anywhere in the list keeps focus in the box, so it stays open. A search returns at most 8 people, so it never needs to scroll. */}
    {showing && <div onMouseDown={e => e.preventDefault()} className="absolute inset-x-0 top-full z-20 mt-1 rounded-[5px] border border-input bg-popover py-1 shadow-lg">
      {error ? <p role="alert" className="px-3 py-2 text-sm mark-bad">{error}</p>
        : !rows ? <p className="px-3 py-2 text-sm text-muted-foreground">Searching…</p>
        : !rows.length && <p className="px-3 py-2 text-sm text-muted-foreground">Nobody matches “{term}”.</p>}
      <div id={id} role="listbox" aria-label="Matching people">{!error && rows?.map((row, i) => <div key={row.id} id={`${id}-${i}`} role="option" aria-selected={i === active} aria-disabled={blocked(row)}
        onMouseEnter={() => { if (!blocked(row)) setActive(i); }} onClick={() => pick(row)}
        className="flex cursor-pointer items-center justify-between gap-4 px-3 py-2 text-sm aria-disabled:cursor-default aria-disabled:opacity-50 aria-selected:bg-secondary">
        <span className="min-w-0"><span className="block truncate">{row.name || row.email}</span>{row.name && <span className="block truncate text-xs text-muted-foreground">{row.email}</span>}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{picked.some(p => p.id === row.id) ? 'Added' : row.plan === 'paying' ? 'Paying, can’t change' : planLabel(row)}</span>
      </div>)}</div>
    </div>}
  </div>;
}
