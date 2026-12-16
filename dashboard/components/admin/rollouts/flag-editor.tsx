'use client';

import { useState } from 'react';
import { Plus, X } from '@phosphor-icons/react/ssr';
import {
  MEAL_PIPELINE,
  readerKeys,
  ROLLOUT_PRESETS,
  type FeatureFlagRecord,
} from '@/lib/admin/rollouts/shared';
import { TextTabs } from '@/components/shared/text-tabs';
import { button, field, mutateRollout, secondary } from './api';
import { ReaderSettings, ReaderSummary } from './reader-settings';

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((item) => s.has(item));
}

function EmailChipList({
  id,
  label,
  hint,
  emails,
  otherEmails,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  hint: string;
  emails: string[];
  otherEmails: string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [inputError, setInputError] = useState('');

  function addDraft() {
    const rawItems = draft
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (rawItems.length === 0) return;

    const next = [...emails];
    for (const item of rawItems) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item)) {
        setInputError(`"${item}" does not look like an email address.`);
        return;
      }
      if (otherEmails.includes(item)) {
        setInputError(`"${item}" is already in the other override list.`);
        return;
      }
      if (!next.includes(item)) {
        next.push(item);
      }
    }
    if (next.length > 50) {
      setInputError('At most 50 override emails per list.');
      return;
    }
    setInputError('');
    setDraft('');
    onChange(next);
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm text-muted-foreground">
          {label}
        </label>
        <span className="text-xs text-[var(--console-faint)]">{hint}</span>
      </div>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          inputMode="email"
          className={field}
          placeholder="user@example.com"
          value={draft}
          disabled={disabled}
          onChange={(e) => {
            setDraft(e.target.value);
            if (inputError) setInputError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addDraft();
            }
          }}
        />
        <button
          type="button"
          className={secondary + ' h-9 shrink-0 px-3'}
          disabled={disabled || !draft.trim()}
          onClick={addDraft}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Add
        </button>
      </div>
      {inputError && (
        <p role="alert" className="text-xs text-foreground mark-bad">
          {inputError}
        </p>
      )}
      {emails.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {emails.map((email) => (
            <span
              key={email}
              className="inline-flex items-center gap-1.5 rounded-[5px] border border-border bg-muted px-2 py-1 text-xs text-foreground"
            >
              <span>{email}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${email}`}
                onClick={() => onChange(emails.filter((e) => e !== email))}
                className="text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-[var(--console-faint)]">None</p>
      )}
    </div>
  );
}

export function FlagEditor({
  flag,
  onSaved,
}: {
  flag: FeatureFlagRecord;
  onSaved: () => void;
}) {
  const initialAllow = flag.allowUsers
    .map((u) => u.email?.toLowerCase())
    .filter((e): e is string => Boolean(e));
  const initialDeny = flag.denyUsers
    .map((u) => u.email?.toLowerCase())
    .filter((e): e is string => Boolean(e));
  const unresolvedCount =
    flag.allowUsers.filter((u) => !u.email).length +
    flag.denyUsers.filter((u) => !u.email).length;

  const [editing, setEditing] = useState(false);
  const [readerConfig, setReaderConfig] = useState(flag.readerConfig);
  const [enabled, setEnabled] = useState(flag.enabled);
  const [rolloutPct, setRolloutPct] = useState(flag.rolloutPct);
  const [allowEmails, setAllowEmails] = useState<string[]>(initialAllow);
  const [denyEmails, setDenyEmails] = useState<string[]>(initialDeny);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const keepOverrides = sameList(allowEmails, initialAllow) && sameList(denyEmails, initialDeny);
  const readerChanged = readerKeys.some((key) => readerConfig?.[key] !== flag.readerConfig?.[key]);
  const dirty = readerChanged || enabled !== flag.enabled || rolloutPct !== flag.rolloutPct || !keepOverrides;

  function resetDraft() {
    setEditing(false);
    setReaderConfig(flag.readerConfig);
    setEnabled(flag.enabled);
    setRolloutPct(flag.rolloutPct);
    setAllowEmails(initialAllow);
    setDenyEmails(initialDeny);
    setReason('');
    setError('');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    setError('');
    try {
      await mutateRollout({
        kind: 'update',
        key: flag.key,
        expectedUpdatedAt: flag.updatedAt,
        readerConfig: readerChanged ? readerConfig : undefined,
        keepOverrides,
        enabled,
        rolloutPct,
        allowEmails,
        denyEmails,
        reason,
      });
      setReason('');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const overrides = flag.allowUsers.length + flag.denyUsers.length;
  const migrationPending = flag.key === MEAL_PIPELINE && !flag.readerConfig;
  const status = !flag.enabled ? 'Off' : flag.rolloutPct === 0 ? 'Overrides only' : `${flag.rolloutPct}%`;

  return (
    <section className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">{flag.label}</h2>
        <button
          type="button"
          className={editing ? 'h-8 text-sm text-muted-foreground hover:text-foreground' : secondary}
          aria-expanded={editing}
          disabled={busy}
          onClick={() => editing ? resetDraft() : setEditing(true)}
        >
          {editing ? 'Cancel' : 'Edit rollout'}
        </button>
      </div>
      {migrationPending && (
        <p className="mt-2 text-xs text-muted-foreground">
          Meal reader settings will be available after the database migration.
        </p>
      )}
      {!editing ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">Rollout</dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-2 text-base font-medium tabular">
              <span className={flag.enabled ? 'mark-good' : 'text-muted-foreground'}>{status}</span>
              {overrides > 0 && (
                <span className="text-xs font-normal text-muted-foreground">
                  {overrides} {overrides === 1 ? 'override' : 'overrides'}
                </span>
              )}
            </dd>
          </div>
          {flag.readerConfig && <ReaderSummary value={flag.readerConfig} />}
        </dl>
      ) : (
        <form onSubmit={save} className="mt-4 grid gap-5">
          {readerConfig && (
            <ReaderSettings value={readerConfig} onChange={setReaderConfig} disabled={busy} />
          )}
          <fieldset disabled={busy} className="grid min-w-0 gap-2">
            <legend className="sr-only">Audience</legend>
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="size-4 accent-[var(--console-accent)]"
                />
                Enable rollout
              </label>
              <label className="flex items-center gap-1 text-sm">
                <input
                  aria-label="Rollout percentage"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  required
                  value={rolloutPct}
                  onChange={(e) => setRolloutPct(Math.max(0, Math.min(100, Number(e.target.value))))}
                  className={field + ' max-w-20 text-right tabular'}
                />
                %
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <input
                aria-label="Rollout percentage slider"
                type="range"
                min={0}
                max={100}
                value={rolloutPct}
                onChange={(e) => setRolloutPct(Number(e.target.value))}
                className="h-4 min-w-32 flex-1 cursor-pointer accent-[var(--console-accent)]"
              />
              <TextTabs
                label="Rollout presets"
                value={String(rolloutPct)}
                onChange={(value) => setRolloutPct(Number(value))}
                items={ROLLOUT_PRESETS.map((pct) => ({ value: String(pct), label: pct + '%' }))}
              />
            </div>
            {!enabled && <p className="text-xs text-muted-foreground">Everyone uses v2 while this rollout is off.</p>}
          </fieldset>

          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer text-sm">
              User overrides
              <span className="ml-2 text-xs text-muted-foreground tabular">
                {keepOverrides ? overrides : allowEmails.length + denyEmails.length}
              </span>
            </summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <EmailChipList
                id={`allow-${flag.key}`}
                label="Always on"
                hint="Use v3"
                emails={allowEmails}
                otherEmails={denyEmails}
                onChange={setAllowEmails}
                disabled={busy}
              />
              <EmailChipList
                id={`deny-${flag.key}`}
                label="Always off"
                hint="Use v2"
                emails={denyEmails}
                otherEmails={allowEmails}
                onChange={setDenyEmails}
                disabled={busy}
              />
            </div>
            {unresolvedCount > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                Editing these lists removes {unresolvedCount} stored overrides without an email.
              </p>
            )}
          </details>

          {dirty && (
            <div className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
              <label className="grid min-w-48 flex-1 gap-1.5 text-xs text-muted-foreground">
                Reason
                <input
                  className={field + ' text-foreground'}
                  required
                  minLength={3}
                  maxLength={300}
                  disabled={busy}
                  placeholder="What changed?"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button className={button} disabled={busy}>
                {busy ? 'Saving…' : 'Save rollout'}
              </button>
            </div>
          )}
          {error && <p role="alert" className="text-sm mark-bad">{error}</p>}
        </form>
      )}
    </section>
  );
}
