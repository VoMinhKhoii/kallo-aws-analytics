'use client';
import dynamic from 'next/dynamic';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft } from '@phosphor-icons/react/ssr';
import { useUrlState } from '@/lib/use-url-state';
import { PageSkeleton } from '@/components/shared/page-skeleton';
import { MetricSection } from '@/components/shared/metric-section';
import { TextTabs } from '@/components/shared/text-tabs';
import { button, field, secondary } from '@/components/admin/premium/shared';
import { LOCALES, LOCALE_NAMES, type Locale } from '@/lib/email/brand';
import { AUTO_GROUPS, filled, overrideProblem, sampleValues, type AutoContent, type AutoLocale, type AutoSummary, type AutoTemplate } from '@/lib/email/auto-check';
import type { ProviderId } from '@/lib/email/input';
import type { CodeEditorHandle } from './code-editor';
import { emailApi, when, type ProviderView } from './api';

const CodeEditor = dynamic(() => import('./code-editor').then(m => m.CodeEditor), { ssr: false, loading: () => <div className="h-full animate-pulse bg-[var(--console-surface)]" /> });
const frame = 'flex h-[640px] min-w-0 flex-col overflow-hidden rounded-[5px] border border-border';

function state(l: { overrideEnabled: boolean; hasOverride: boolean } | undefined): { text: string; mark: string } {
  if (!l) return { text: 'Missing', mark: 'mark-bad' };
  if (l.overrideEnabled && l.hasOverride) return { text: 'Your version', mark: 'mark-good' };
  if (l.hasOverride) return { text: 'Draft, off', mark: 'mark-warn' };
  return { text: 'Kallo’s default', mark: '' };
}

/** Asked before the page leaves this tab; an editor with unsaved edits answers with a question. */
export type MayLeave = RefObject<() => boolean>;

/** Every email Kallo sends on its own, with the founder's version where one is live. */
export function AutomaticEmails({ providers, testAddress, mayLeave }: { providers: ProviderView[]; testAddress: string; mayLeave: MayLeave }) {
  const [open, setOpen] = useUrlState('auto', '');
  const [data, setData] = useState<{ missing?: string; templates?: AutoSummary[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { setData(await emailApi('?automatic=')); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (open) return <AutoEmailEditor key={open} name={open} providers={providers} testAddress={testAddress} mayLeave={mayLeave} onBack={() => { setOpen(''); void load(); }} />;
  if (error) return <p role="alert" className="text-sm text-foreground mark-bad">{error}</p>;
  if (!data) return <PageSkeleton title="Automatic emails" cells={0} charts={0} rows />;
  if (data.missing) return <p className="text-sm text-muted-foreground">{data.missing} The list fills in on its own once Kallo’s migration is on the database.</p>;
  const all = data.templates ?? [];
  const known = new Set(AUTO_GROUPS.flatMap(g => g.keys));
  const groups = [...AUTO_GROUPS, { title: 'Other', keys: all.map(t => t.key).filter(k => !known.has(k)) }];
  return <div className="grid gap-8">
    <p className="max-w-3xl text-sm text-muted-foreground">The emails Kallo sends by itself: sign-in codes, links, waitlist and launch mail. Kallo sends its own default unless you turn on your version. A version missing a required placeholder is never used.</p>
    {groups.map(g => {
      const rows = g.keys.map(k => all.find(t => t.key === k) ?? { key: k, description: '', locales: {} });
      if (!rows.length) return null;
      return <MetricSection key={g.title} title={g.title}>
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
          <thead><tr className="h-9 border-y border-border text-left text-xs text-[var(--console-faint)]"><th className="font-normal">Email</th><th className="font-normal">When it goes out</th>{LOCALES.map(l => <th key={l} className="w-32 font-normal">{LOCALE_NAMES[l]}</th>)}</tr></thead>
          <tbody>{rows.map(t => <tr key={t.key} className="border-b border-border align-top transition-colors hover:bg-secondary">
            <td className="py-3 pr-4"><button type="button" className="text-left font-mono text-xs hover:underline disabled:no-underline disabled:opacity-60" disabled={!t.description} onClick={() => setOpen(t.key)}>{t.key}</button></td>
            <td className="py-3 pr-4 text-muted-foreground">{t.description || 'Kallo has not added this email yet.'}</td>
            {LOCALES.map(l => { const s = state(t.locales[l]); return <td key={l} className={'py-3 text-xs ' + s.mark}>{s.text}</td>; })}
          </tr>)}</tbody>
        </table></div>
      </MetricSection>;
    })}
  </div>;
}

const same = (a: AutoContent, b: AutoContent) => a.subject === b.subject && a.html === b.html && a.text === b.text;

function AutoEmailEditor({ name, providers, testAddress, onBack, mayLeave }: { name: string; providers: ProviderView[]; testAddress: string; onBack: () => void; mayLeave: MayLeave }) {
  const [template, setTemplate] = useState<AutoTemplate | null>(null);
  const [work, setWork] = useState<Partial<Record<Locale, AutoContent>>>({});
  const [lang, setLang] = useState<Locale>('en');
  const [view, setView] = useState<'mine' | 'default'>('mine');
  const [part, setPart] = useState<'html' | 'text'>('html');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const usable = providers.filter(p => p.configured);
  const [provider, setProvider] = useState<ProviderId>((usable.find(p => p.id === 'cloudflare') ?? usable[0] ?? providers[0]).id);
  const [testTo, setTestTo] = useState(testAddress);
  const editor = useRef<CodeEditorHandle>(null);

  const adopt = useCallback((t: AutoTemplate) => {
    setTemplate(t);
    setWork(Object.fromEntries(Object.values(t.locales).map(l => [l!.locale, structuredClone(l!.override ?? l!.defaults)])));
  }, []);
  useEffect(() => {
    let live = true;
    emailApi<{ template?: AutoTemplate; missing?: string }>(`?automatic=${encodeURIComponent(name)}`).then(r => { if (!live) return; if (r.template) adopt(r.template); else setError(r.missing ?? 'That email no longer exists in Kallo.'); }, e => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [name, adopt]);

  const one: AutoLocale | undefined = template?.locales[lang];
  const content = work[lang];
  const saved = one?.override ?? null;
  const dirty = Boolean(one && content && !same(content, saved ?? one.defaults));
  const anyDirty = Boolean(template && LOCALES.some(l => { const x = template.locales[l]; const w = work[l]; return x && w && !same(w, x.override ?? x.defaults); }));
  const problem = template && one && content ? overrideProblem(content, template.variables, one.defaults) : null;
  const values = useMemo(() => sampleValues(template?.variables ?? [], lang), [template, lang]);
  const shown = useDeferredValue(view === 'default' ? one?.defaults : content);
  const out = useMemo(() => shown ? filled(shown, values) : null, [shown, values]);
  const info = providers.find(p => p.id === provider)!;

  useEffect(() => {
    if (!anyDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [anyDirty]);

  useEffect(() => {
    mayLeave.current = () => !anyDirty || window.confirm('Leave without saving?');
    return () => { mayLeave.current = () => true; };
  }, [anyDirty, mayLeave]);

  const patch = (p: Partial<AutoContent>) => { setNotice(''); setWork(w => ({ ...w, [lang]: { ...w[lang]!, ...p } })); };
  // Saving or resetting replaces the working copy only if nobody typed meanwhile; turning on or off never does.
  async function act(label: string, body: { action: string } & Record<string, unknown>, done: string) {
    const before = content;
    setBusy(label); setError(''); setNotice('');
    try {
      const r = await emailApi<{ template: AutoTemplate }>('', { key: name, locale: lang, ...body });
      setTemplate(r.template);
      const fresh = r.template.locales[lang];
      if (fresh && body.action !== 'auto-enable') setWork(w => w[lang] === before ? { ...w, [lang]: structuredClone(fresh.override ?? fresh.defaults) } : w);
      setNotice(done);
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  }
  async function sendTest() {
    if (!content) return;
    setBusy('test'); setError(''); setNotice('');
    try {
      const r = await emailApi<{ results: { to: string; ok: boolean; error?: string }[] }>('', { action: 'auto-test', key: name, locale: lang, content: view === 'default' && one ? one.defaults : content, provider, to: testTo.split(/[\s,;]+/).filter(Boolean) });
      const bad = r.results.filter(x => !x.ok);
      if (bad.length) setError(bad.map(x => `${x.to}: ${x.error}`).join(' · ')); else setNotice(`Test sent to ${r.results.map(x => x.to).join(', ')} with sample values.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  }

  if (!template) return <div className="grid gap-4">
    <div><button type="button" className={secondary} onClick={onBack}><ArrowLeft className="size-3.5" aria-hidden />Automatic emails</button></div>
    {error ? <p role="alert" className="text-sm text-foreground mark-bad">{error}</p> : <PageSkeleton title="Email" cells={0} charts={1} rows />}
  </div>;

  const status = !one ? 'Kallo has no version of this email in this language.' : one.overrideEnabled && saved ? 'Kallo sends your version.' : saved ? 'Your version is saved as a draft. Kallo sends its default.' : 'Kallo sends its default. Edit below to make your own version.';
  return <fieldset disabled={busy !== '' && busy !== 'test'} className="m-0 grid min-w-0 gap-6 border-0 p-0">
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" className={secondary} onClick={() => { if (mayLeave.current()) onBack(); }}><ArrowLeft className="size-3.5" aria-hidden />Automatic emails</button>
      <h2 className="font-mono text-sm">{template.key}</h2>
    </div>
    <p className="max-w-3xl text-sm text-muted-foreground">{template.description}</p>
    {template.variables.length > 0 && <div className="grid gap-2 text-xs">
      <p className="text-[var(--console-faint)]">Placeholders. Click one to add it to the HTML at the cursor. The preview and tests fill them with sample values.</p>
      <ul className="flex flex-wrap gap-2">{template.variables.map(v => <li key={v.name}><button type="button" className={secondary} title={v.description} onClick={() => editor.current?.insert(`{{${v.name}}}`)}>{`{{${v.name}}}`}{v.required && <span className="text-[var(--console-amber)]">required</span>}</button></li>)}</ul>
      <ul className="grid gap-1 text-muted-foreground">{template.variables.map(v => <li key={v.name}><span className="font-mono text-foreground">{v.name}</span>: {v.description || 'No description'} · sample “{values[v.name]}”</li>)}</ul>
    </div>}

    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 border-b border-border">
        <div role="tablist" aria-label="Language" className="flex gap-6">
          {LOCALES.map(l => { const s = state(template.locales[l] && { overrideEnabled: template.locales[l]!.overrideEnabled, hasOverride: Boolean(template.locales[l]!.override) }); return <button key={l} role="tab" type="button" aria-selected={lang === l} onClick={() => setLang(l)} className="-mb-px border-b-2 border-transparent py-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--console-accent)] aria-selected:border-[var(--console-accent)] aria-selected:text-foreground">
            {LOCALE_NAMES[l]}<span className={'ml-2 text-xs ' + s.mark}>{s.text}</span>
          </button>; })}
        </div>
      </div>
      <p className="text-sm">{status}{one?.overrideUpdatedAt && <span className="text-xs text-[var(--console-faint)]"> Last changed {when(one.overrideUpdatedAt)}{one.overrideUpdatedByEmail && ` by ${one.overrideUpdatedByEmail}`}.</span>}</p>
      {error && <p role="alert" className="text-sm text-foreground mark-bad">{error}</p>}
      {notice && <p role="status" className="text-sm text-foreground mark-good">{notice}</p>}
      {one && content && <>
        <label className="grid gap-2 text-sm">Subject<input className={field} value={content.subject} maxLength={300} onChange={e => patch({ subject: e.target.value })} /></label>
        <div className="grid min-h-0 gap-4 lg:grid-cols-2">
          <div className={frame}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-1">
              <TextTabs label="Edit" value={part} onChange={v => setPart(v as typeof part)} items={[{ value: 'html', label: 'HTML' }, { value: 'text', label: 'Plain text' }]} />
              {dirty && <button type="button" className="text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => { if (window.confirm(`Undo your unsaved ${LOCALE_NAMES[lang]} edits?`)) setWork(w => ({ ...w, [lang]: structuredClone(saved ?? one.defaults) })); }}>Undo edits</button>}
            </div>
            <div className="min-h-0 flex-1">{part === 'html'
              ? <CodeEditor ref={editor} label={`${LOCALE_NAMES[lang]} HTML`} value={content.html} onChange={html => patch({ html })} />
              : <textarea aria-label={`${LOCALE_NAMES[lang]} plain text`} spellCheck={false} className="h-full w-full resize-none border-0 bg-[var(--console-surface)] p-4 font-mono text-xs leading-5 outline-none" value={content.text} onChange={e => patch({ text: e.target.value })} />}</div>
          </div>
          <div className={frame}>
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-border px-4 py-1">
              <TextTabs label="Show" value={view} onChange={v => setView(v as typeof view)} items={[{ value: 'mine', label: saved || dirty ? 'Your version' : 'Editing (copy of default)' }, { value: 'default', label: 'Kallo’s default' }]} />
            </div>
            <div className="grid gap-1 border-b border-border px-4 py-3 text-xs"><p className="truncate font-medium text-foreground">{out?.subject || <span className="text-muted-foreground">No subject</span>}</p></div>
            <div className="min-h-0 flex-1 overflow-auto bg-white">
              {part === 'html'
                ? <iframe title="Email preview" sandbox="" srcDoc={out?.html ?? ''} className="block h-full min-h-[560px] w-full border-0" />
                : <pre className="whitespace-pre-wrap p-6 font-mono text-xs leading-relaxed text-[#3d3d3a]">{out?.text}</pre>}
            </div>
          </div>
        </div>
        {problem && <p role="alert" className="text-sm text-foreground mark-bad">{problem}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={secondary + ' h-9'} disabled={!!busy || !!problem || !dirty} onClick={() => void act('save', { action: 'auto-save', content, enabled: false }, 'Saved as a draft. Kallo still sends its default.')}>{busy === 'save' ? 'Saving…' : 'Save as draft'}</button>
          <button type="button" className={button} disabled={!!busy || !!problem || (!dirty && (!saved || one.overrideEnabled))} onClick={() => { if (window.confirm(`Kallo will send your ${LOCALE_NAMES[lang]} version from now on. Continue?`)) void act('live', dirty ? { action: 'auto-save', content, enabled: true } : { action: 'auto-enable', enabled: true }, dirty ? 'Saved and turned on. Kallo sends your version from now on.' : 'Turned on. Kallo sends your version from now on.'); }}>{busy === 'live' ? 'Saving…' : dirty || !saved ? 'Save and turn on' : 'Turn on'}</button>
          {saved && one.overrideEnabled && <button type="button" className={secondary + ' h-9'} disabled={!!busy} onClick={() => void act('off', { action: 'auto-enable', enabled: false }, 'Turned off. Kallo sends its default; your version stays saved.')}>Turn off</button>}
          {saved && <button type="button" className={secondary + ' h-9'} disabled={!!busy} onClick={() => { if (window.confirm(`Delete your ${LOCALE_NAMES[lang]} version? Kallo goes back to its default.`)) void act('reset', { action: 'auto-reset' }, 'Back to Kallo’s default.'); }}>Reset to default</button>}
          {dirty && <span className="text-xs text-[var(--console-faint)]">Unsaved changes</span>}
        </div>
      </>}
    </section>

    {one && content && <section className="grid max-w-3xl gap-4 border-t border-border pt-5">
      <h2 className="text-base font-medium">Send a test</h2>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <label className="grid gap-2 text-sm">To<input className={field} value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@kallo.fit" /></label>
        <label className="grid gap-2 text-sm">With<select className={field} value={provider} onChange={e => setProvider(e.target.value as ProviderId)}>{providers.map(p => <option key={p.id} value={p.id} disabled={!p.configured}>{p.label}{p.configured ? '' : ' (not set up)'}</option>)}</select></label>
        <button type="button" className={secondary + ' h-9'} disabled={!!busy || !info.configured || !testTo.trim()} onClick={() => void sendTest()}>{busy === 'test' ? 'Sending…' : 'Send test'}</button>
      </div>
      <p className="text-xs text-[var(--console-faint)]">Sends what the preview shows ({view === 'default' ? 'Kallo’s default' : 'your version, saved or not'}), in {LOCALE_NAMES[lang]}, with sample values and [Test] in the subject.</p>
    </section>}
  </fieldset>;
}
