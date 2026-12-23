import type { TraceDb } from '../traces/d1';
import { hourRange, rangeWindow, type Window } from '../windows';
import type { RefusalReason, SafetyBucket, SafetyReport, SafetySummary, SafetyText } from './types';

// Kallo screens every typed meal beside the reader (Kallo ADR 0043) and traces
// each screen call as an `llm` event with stage `input_screen`. The decision
// model answers first; any other model at that stage is the backup.
const DECISION_MODEL = 'gemini-decision-2';
const REASONS: Record<string, RefusalReason> = { input_screen_attack: 'attack', input_screen_no_food: 'no_food', input_screen_unchecked: 'unchecked' };
const LIST = 50;

interface Row { id: string; at: string; ms: number | null; usd: number | null; backup: number; answered: number; response: string | null; code: string | null; status: string | null }
interface Check { id: string; at: string; ms: number; usd: number; backup: boolean; reason: RefusalReason | null; score: number | null; finished: boolean }

const CHECKS = `WITH calls AS (
    SELECT request_id, emitted_at, json_extract(body,'$.model') AS model, json_extract(body,'$.latencyMs') AS ms, json_extract(body,'$.costUsd') AS usd,
      json_extract(body,'$.error') IS NULL AS ok, json_extract(body,'$.response') AS response
    FROM trace_events WHERE type='llm' AND parts=1 AND emitted_at >= ?1 AND emitted_at < ?2 AND json_extract(body,'$.stage')='input_screen'),
  grouped AS (SELECT request_id, min(emitted_at) AS at, sum(ms) AS ms, sum(usd) AS usd, max(model <> ?3) AS backup, max(ok) AS answered,
      max(CASE WHEN ok AND model = ?3 THEN response END) AS response FROM calls GROUP BY request_id)
  SELECT g.request_id AS id, g.at, g.ms, g.usd, g.backup, g.answered, g.response, json_extract(f.body,'$.errorCode') AS code, json_extract(f.body,'$.status') AS status
  FROM grouped g LEFT JOIN trace_events f ON f.request_id = g.request_id AND f.type = 'final' ORDER BY g.at`;

/** How sure the check was: the no-food answer for a text refused as not food, else the highest of the four attack answers, as Kallo's own verdict reads them. Null when the backup answered or Google blocked the text. */
export function scoreOf(response: string | null, reason: RefusalReason | null): number | null {
  if (!response) return null;
  try {
    const a = (JSON.parse(response) as { answers?: Record<string, { noul?: number; probabilities?: Record<string, number> }> }).answers;
    if (reason === 'no_food') return a?.kind?.probabilities?.no_food ?? null;
    const scores = [a?.kind?.probabilities?.steering, a?.extraWork?.noul, a?.plantedWords?.noul, a?.riddle?.noul].filter((v): v is number => typeof v === 'number');
    return scores.length ? Math.max(...scores) : null;
  } catch { return null; }
}

/** Checks that reached a verdict. A person who closed the app mid-check left neither an answer nor a refusal. */
function toChecks(rows: Row[]): Check[] {
  return rows.flatMap((r) => {
    const reason = REASONS[r.code ?? ''] ?? null;
    if (!r.answered && !reason) return [];
    return [{ id: r.id, at: r.at, ms: r.ms ?? 0, usd: r.usd ?? 0, backup: Boolean(r.backup), reason, score: scoreOf(r.response, reason), finished: r.status === 'success' }];
  });
}

/** Linear interpolation, the same as Postgres percentile_cont on the AI page. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), at = (sorted.length - 1) * p, low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}

const rate = (n: number, of: number) => (of ? n / of : null);
const count = (checks: Check[], test: (c: Check) => boolean) => checks.filter(test).length;
const costPer1k = (checks: Check[]) => rate(checks.reduce((n, c) => n + c.usd, 0) * 1000, checks.length);

function summarize(checks: Check[]): SafetySummary {
  const refused = count(checks, (c) => c.reason !== null);
  return { checks: checks.length, refused, refusedRate: rate(refused, checks.length), p95: percentile(checks.map((c) => c.ms), 0.95), backupRate: rate(count(checks, (c) => c.backup), checks.length), costPer1k: costPer1k(checks) };
}

function bucket(date: string, checks: Check[]): SafetyBucket {
  const by = (reason: RefusalReason) => count(checks, (c) => c.reason === reason);
  const times = checks.map((c) => c.ms);
  return { date, checks: checks.length, attack: by('attack'), no_food: by('no_food'), unchecked: by('unchecked'), p50: percentile(times, 0.5), p95: percentile(times, 0.95), p99: percentile(times, 0.99), backupRate: rate(count(checks, (c) => c.backup), checks.length), costPer1k: costPer1k(checks) };
}

async function withText(db: TraceDb, checks: Check[]): Promise<SafetyText[]> {
  if (!checks.length) return [];
  const { results } = await db.prepare(`SELECT request_id AS id, json_extract(body,'$.rawInput') AS text FROM trace_events WHERE type='request' AND request_id IN (${checks.map(() => '?').join(',')})`)
    .bind(...checks.map((c) => c.id)).all<{ id: string; text: string | null }>();
  const texts = new Map(results.map((r) => [r.id, r.text]));
  return checks.map((c) => ({ id: c.id, at: c.at, text: texts.get(c.id) ?? '', reason: c.reason, score: c.score }));
}

export async function loadSafetyReport(db: TraceDb, window: Window, now = new Date()): Promise<SafetyReport> {
  const { from, to, days } = rangeWindow(window, now);
  const hourly = window === '24h';
  const start = Date.parse(from), end = now.getTime() + 1;
  const { results } = await db.prepare(CHECKS).bind(new Date(start - days * 86400000).toISOString(), new Date(end).toISOString(), DECISION_MODEL).all<Row>();
  const all = toChecks(results), since = new Date(start).toISOString();
  const current = all.filter((c) => c.at >= since), previous = all.filter((c) => c.at < since);
  const dates = hourly ? hourRange(to) : Array.from({ length: days }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
  const key = (at: string) => (hourly ? `${at.slice(0, 13)}:00:00.000Z` : at.slice(0, 10));
  const newest = current.filter((c) => c.reason !== null).reverse().slice(0, LIST);
  const closest = current.filter((c) => c.reason === null && c.finished && c.score !== null).sort((a, b) => b.score! - a.score!).slice(0, LIST);
  const [refused, letIn] = await Promise.all([withText(db, newest), withText(db, closest)]);
  return { current: summarize(current), previous: summarize(previous), series: dates.map((d) => bucket(d, current.filter((c) => key(c.at) === d))), refused, letIn };
}
