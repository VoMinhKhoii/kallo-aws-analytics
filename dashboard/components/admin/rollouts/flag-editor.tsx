'use client';

import { useState } from 'react';
import { Plus, X } from '@phosphor-icons/react/ssr';
import {
  MEAL_PIPELINE,
  ROLLOUT_PRESETS,
  describeFlagState,
  type FeatureFlagRecord,
} from '@/lib/admin/rollouts/shared';
import { button, field, formatTimestamp, mutateRollout, secondary } from './api';
import { ReaderSettings } from './reader-settings';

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

  const [readerConfig, setReaderConfig] = useState(flag.readerConfig);
  const [enabled, setEnabled] = useState(flag.enabled);
  const [rolloutPct, setRolloutPct] = useState(flag.rolloutPct);
  const [allowEmails, setAllowEmails] = useState<string[]>(initialAllow);
  const [denyEmails, setDenyEmails] = useState<string[]>(initialDeny);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const keepOverrides = sameList(allowEmails, initialAllow) && sameList(denyEmails, initialDeny);
  const readerChanged =
    readerConfig?.model !== flag.readerConfig?.model ||
    readerConfig?.effort !== flag.readerConfig?.effort ||
    readerConfig?.cache !== flag.readerConfig?.cache;
  const dirty = readerChanged || enabled !== flag.enabled || rolloutPct !== flag.rolloutPct || !keepOverrides;

  function resetDraft() {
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

  const liveSummary = describeFlagState({ enabled: flag.enabled, rolloutPct: flag.rolloutPct });

  return (
    <form onSubmit={save} className="grid gap-5 border-b border-border pb-8 last:border-b-0">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-medium text-foreground">{flag.label}</h3>
            <code className="rounded-[4px] bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
              {flag.key}
            </code>
          </div>
          {flag.description && (
            <p className="mt-1 text-sm text-muted-foreground">{flag.description}</p>
          )}
          <p className="mt-1.5 text-xs text-[var(--console-faint)]">
            Last updated {formatTimestamp(flag.updatedAt)}
            {flag.updatedByEmail ? ` · ${flag.updatedByEmail}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`text-xs font-medium ${
              flag.enabled ? 'mark-good' : 'text-muted-foreground'
            }`}
          >
            {liveSummary}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`Toggle ${flag.label}`}
            disabled={busy}
            onClick={() => setEnabled((prev) => !prev)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--console-blue)] disabled:opacity-40 ${
              enabled
                ? 'border-[var(--console-accent)] bg-[var(--console-accent)]'
                : 'border-input bg-muted'
            }`}
          >
            <span
              className={`inline-block size-4 rounded-full bg-background transition-transform ${
                enabled ? 'translate-x-5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </div>

      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label
            htmlFor={`rollout-pct-${flag.key}`}
            className="text-sm text-muted-foreground"
          >
            Rollout percentage
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {ROLLOUT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={busy}
                onClick={() => setRolloutPct(preset)}
                className={`h-7 rounded-[5px] border px-2.5 text-xs tabular transition-colors ${
                  rolloutPct === preset
                    ? 'border-[var(--console-accent)] bg-secondary font-medium text-foreground'
                    : 'border-border text-muted-foreground hover:bg-secondary hover:text-foreground'
                }`}
              >
                {preset}%
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-4">
          <input
            aria-label={`Rollout percentage slider for ${flag.label}`}
            type="range"
            min={0}
            max={100}
            step={1}
            disabled={busy}
            value={rolloutPct}
            onChange={(e) => setRolloutPct(Number(e.target.value))}
            className="h-2 flex-1 cursor-pointer accent-[var(--console-accent)] disabled:opacity-40"
          />
          <div className="flex items-center gap-1.5">
            <input
              id={`rollout-pct-${flag.key}`}
              type="number"
              min={0}
              max={100}
              step={1}
              required
              disabled={busy}
              value={rolloutPct}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) {
                  setRolloutPct(Math.max(0, Math.min(100, Math.round(n))));
                }
              }}
              className={field + ' tabular w-20 text-right'}
            />
            <span className="text-sm text-muted-foreground">%</span>
          </div>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Sticky per-user cohort via deterministic SHA-256 hash. Raising the percentage strictly
          adds users without flipping existing ones.
          {!enabled &&
            ' The master toggle is off, so all users stay on v2 until it is turned back on.'}
        </p>
      </div>

      {readerConfig ? (
        <ReaderSettings value={readerConfig} onChange={setReaderConfig} disabled={busy} />
      ) : flag.key === MEAL_PIPELINE && (
        <p className="text-sm text-muted-foreground">
          Meal reader settings will be available after the database migration.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <EmailChipList
          id={`allow-${flag.key}`}
          label="Always On (allowlist)"
          hint="Force v3 regardless of %"
          emails={allowEmails}
          otherEmails={denyEmails}
          onChange={setAllowEmails}
          disabled={busy}
        />
        <EmailChipList
          id={`deny-${flag.key}`}
          label="Always Off (denylist)"
          hint="Force v2 regardless of %"
          emails={denyEmails}
          otherEmails={allowEmails}
          onChange={setDenyEmails}
          disabled={busy}
        />
      </div>

      {unresolvedCount > 0 && (
        <p className="text-xs text-muted-foreground">
          Note: {unresolvedCount} stored override user ID(s) have no email in auth.users and will
          be cleared only if you edit the override lists.
        </p>
      )}

      <label className="grid gap-2 text-sm text-muted-foreground">
        Reason
        <input
          className={field}
          required
          minLength={3}
          maxLength={300}
          disabled={busy}
          placeholder="Why are you changing this rollout?"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>

      <p className="text-xs leading-5 text-[var(--console-faint)]">
        Kallo servers cache flag state for up to 30 seconds. Setting{' '}
        <code className="font-mono">SINGLE_CALL_PIPELINE_ENABLED=false</code> in Cloud Run
        overrides this flag immediately as an emergency kill switch.
      </p>

      {error && (
        <p role="alert" className="text-sm text-foreground mark-bad">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button className={button} disabled={busy || !dirty}>
          {busy ? 'Saving…' : 'Save rollout'}
        </button>
        {dirty && (
          <button
            type="button"
            className={secondary + ' h-9'}
            disabled={busy}
            onClick={resetDraft}
          >
            Discard changes
          </button>
        )}
      </div>
    </form>
  );
}
