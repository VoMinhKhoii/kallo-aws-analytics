'use client';
import Link from 'next/link';
import { useState } from 'react';
import { MetricSection } from '@/components/shared/metric-section';
import { TextTabs } from '@/components/shared/text-tabs';
import { utcWhen } from '@/lib/traces-ui/graph';
import type { RefusalReason, SafetyText } from '@/lib/safety-check/types';
import { useUrlState } from '@/lib/use-url-state';
import type { Window } from '@/lib/windows';

const FIRST = 10;
const COLS = 'grid grid-cols-[minmax(0,1fr)_104px_48px] items-center gap-4 md:grid-cols-[minmax(0,1fr)_128px_88px_112px]';
const REASONS: Record<RefusalReason, { label: string; tone: string }> = {
  attack: { label: 'Attack', tone: 'text-[var(--console-brick)]' },
  no_food: { label: 'Not food', tone: 'text-muted-foreground' },
  unchecked: { label: 'Could not check', tone: 'text-[var(--console-amber)]' },
};
const LISTS = [{ value: 'refused', label: 'Refused' }, { value: 'let-in', label: 'Closest to refused' }] as const;

/** What people typed: every refusal, or the meals that scored nearest to one. Each row opens its trace. */
export function SafetyTexts({ refused, letIn, window }: { refused: SafetyText[]; letIn: SafetyText[]; window: Window }) {
  const [list, setList] = useUrlState('list', 'refused', LISTS.map((l) => l.value));
  const [all, setAll] = useState(false);
  const rows = list === 'refused' ? refused : letIn;
  return <MetricSection title="Meals" action={<TextTabs label="List" value={list} onChange={(v) => { setAll(false); setList(v); }} items={[...LISTS]} />} empty={rows.length === 0} emptyLabel="None in this window.">
    <div role="table" aria-label="Meals" className="text-sm">
      <div role="row" className={`${COLS} h-8 border-b border-border text-xs text-[var(--console-faint)]`}>
        <span role="columnheader">Typed</span><span role="columnheader">Result</span><span role="columnheader" className="text-right" title="How sure the check was, 0 to 1. Let-in meals show their attack score.">Score</span><span role="columnheader" className="hidden text-right md:block">When</span>
      </div>
      {(all ? rows : rows.slice(0, FIRST)).map((r) => <Link key={r.id} role="row" href={`/traces/${r.id}?w=${window}`} className={`${COLS} h-11 border-b border-border transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--console-accent)]`}>
        <span role="cell" title={r.text} className="truncate">{r.text || 'Text not recorded'}</span>
        <span role="cell" className={`truncate ${r.reason ? REASONS[r.reason].tone : 'text-muted-foreground'}`}>{r.reason ? REASONS[r.reason].label : 'Let in'}</span>
        <span role="cell" className="tabular text-right">{r.score == null ? '—' : r.score.toFixed(2)}</span>
        <span role="cell" className="hidden text-right whitespace-nowrap text-muted-foreground md:block">{utcWhen(r.at)}</span>
      </Link>)}
    </div>
    {!all && rows.length > FIRST && <button type="button" onClick={() => setAll(true)} className="mt-3 self-start text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--console-accent)]">Show {rows.length - FIRST} more</button>}
  </MetricSection>;
}
