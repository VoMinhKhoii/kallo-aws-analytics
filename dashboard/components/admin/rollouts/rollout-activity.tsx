'use client';

import { useState } from 'react';
import {
  describeFlagState,
  type FeatureFlagAuditRecord,
  type FeatureFlagSnapshot,
} from '@/lib/admin/rollouts/shared';
import { button, field, formatTimestamp, mutateRollout, secondary } from './api';

function describeOverrides(state: FeatureFlagSnapshot): string {
  const parts: string[] = [];
  if (state.allowUserIds.length > 0) parts.push(`${state.allowUserIds.length} allow`);
  if (state.denyUserIds.length > 0) parts.push(`${state.denyUserIds.length} deny`);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

function describeTransition(row: FeatureFlagAuditRecord): string {
  const before = describeFlagState(row.beforeState) + describeOverrides(row.beforeState);
  const after = describeFlagState(row.afterState) + describeOverrides(row.afterState);
  return `${before} → ${after}`;
}

export function RolloutActivity({
  rows,
  onSaved,
}: {
  rows: FeatureFlagAuditRecord[];
  onSaved: () => void;
}) {
  const [undoId, setUndoId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submitUndo(e: React.FormEvent) {
    e.preventDefault();
    if (!undoId) return;
    setBusy(true);
    setError('');
    try {
      await mutateRollout({ kind: 'undo', auditId: undoId, reason });
      setUndoId(null);
      setReason('');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (rows.length === 0) {
    return (
      <p className="py-6 text-sm text-muted-foreground">
        No rollout changes recorded yet. Updates and undos will appear here.
      </p>
    );
  }

  return (
    <div className="divide-y divide-[var(--console-rule)]">
      {rows.map((row) => (
        <div className="py-4" key={row.id}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 break-words">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium capitalize text-foreground">{row.action}</span>
                <code className="rounded-[4px] bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                  {row.flagKey}
                </code>
                <span className="text-sm text-muted-foreground">{describeTransition(row)}</span>
              </div>
              <p className="mt-1 text-sm text-foreground">{row.reason}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                {formatTimestamp(row.createdAt)} · {row.adminEmail}
              </p>
            </div>

            {row.undoneAt ? (
              <span className="text-xs text-muted-foreground">
                Undone{row.undoneByEmail ? ` by ${row.undoneByEmail}` : ''}
              </span>
            ) : (
              row.action === 'update' && (
                <button
                  type="button"
                  className={secondary}
                  onClick={() => {
                    setUndoId(row.id);
                    setReason('');
                    setError('');
                  }}
                >
                  Undo
                </button>
              )
            )}
          </div>

          {undoId === row.id && (
            <form onSubmit={submitUndo} className="mt-4 grid gap-3 max-w-xl">
              <p className="text-xs text-muted-foreground">
                Restore <code className="font-mono">{row.flagKey}</code> back to{' '}
                <strong className="font-medium text-foreground">
                  {describeFlagState(row.beforeState)}
                  {describeOverrides(row.beforeState)}
                </strong>
                .
              </p>
              <label className="sr-only" htmlFor={`undo-reason-${row.id}`}>
                Reason for undo
              </label>
              <input
                id={`undo-reason-${row.id}`}
                className={field}
                required
                minLength={3}
                maxLength={300}
                disabled={busy}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for undo"
              />
              {error && (
                <p role="alert" className="text-sm text-foreground mark-bad">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={button} disabled={busy}>
                  {busy ? 'Undoing…' : 'Confirm undo'}
                </button>
                <button
                  type="button"
                  className={secondary + ' h-9'}
                  disabled={busy}
                  onClick={() => setUndoId(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      ))}
    </div>
  );
}
