'use client';
import { useState } from 'react';
import { field } from '@/components/admin/premium/shared';

export type Batch = number | 'all';
const SIZES = [25, 50, 100];

/** How many emails to send before pausing: a preset size, a custom number, or (when allowed) everyone. */
export function BatchSize({ label, value, onChange, allowAll = false }: { label: string; value: Batch; onChange: (v: Batch) => void; allowAll?: boolean }) {
  const [custom, setCustom] = useState(value !== 'all' && !SIZES.includes(value));
  const choice = value === 'all' ? 'all' : custom ? 'custom' : String(value);
  return <div className="flex flex-wrap items-end gap-2">
    <label className="grid gap-2 text-sm">{label}
      <select className={field + ' w-56'} value={choice} onChange={e => {
        const v = e.target.value;
        setCustom(v === 'custom');
        onChange(v === 'all' ? 'all' : v === 'custom' ? (value === 'all' ? 200 : value) : Number(v));
      }}>
        {allowAll && <option value="all">Everyone now</option>}
        {SIZES.map(n => <option key={n} value={n}>{allowAll ? `First ${n}, then pause` : `${n} emails`}</option>)}
        <option value="custom">{allowAll ? 'A number I choose, then pause' : 'A number I choose'}</option>
      </select>
    </label>
    {custom && value !== 'all' && <label className="grid gap-2 text-sm"><span className="sr-only">Number of emails</span>
      <input type="number" min={1} max={10000} className={field + ' w-28'} value={value} onChange={e => onChange(Math.max(1, Math.min(10000, Math.floor(Number(e.target.value) || 1))))} />
    </label>}
  </div>;
}
