import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { loadSafetyReport, percentile, scoreOf } from '../report';
import type { TraceDb } from '../../traces/d1';

const NOW = new Date('2026-12-24T12:30:00.000Z');
const scores = (steering: number, riddle = 0) => JSON.stringify({ blocked: false, answers: { kind: { type: 'choice', probabilities: { food: 1 - steering, steering, no_food: 0.04 } }, extraWork: { type: 'noul', noul: 0.01 }, plantedWords: { type: 'noul', noul: 0.02 }, riddle: { type: 'noul', noul: riddle } } });

// The real trace-ingest schema on SQLite, the engine D1 runs.
function store() {
  const lite = new DatabaseSync(':memory:');
  lite.exec(readFileSync(new URL('../../../../trace-ingest/migrations/0001_trace_store.sql', import.meta.url), 'utf8'));
  const db: TraceDb = { prepare: (query) => ({ bind: (...values) => ({ all: async <T,>() => ({ results: (query.includes('?1') ? lite.prepare(query).all(Object.fromEntries(values.map((v, i) => [i + 1, v])) as never) : lite.prepare(query).all(...(values as never[]))) as T[] }) }) }) };
  let seq = 0;
  const event = (id: string, type: string, at: string, body: object) => lite.prepare('INSERT INTO trace_events VALUES (?,?,1,1,?,?,?,0,?)').run(id, `e${++seq}`, seq, type, at, JSON.stringify(body));
  const meal = (id: string, at: string, text: string, calls: object[], final: object | null) => {
    event(id, 'request', at, { rawInput: text });
    for (const c of calls) event(id, 'llm', at, { stage: 'input_screen', model: 'gemini-decision-2', latencyMs: 400, costUsd: 0.0001, error: null, response: scores(0.02), ...c });
    event(id, 'llm', at, { stage: 'decomposition', model: 'claude-opus-5-5', latencyMs: 9000, costUsd: 0.01, error: null, response: '{}' });
    if (final) event(id, 'final', at, { status: 'success', errorCode: null, ...final });
  };
  return { db, meal, event };
}

test('counts refusals by reason and leaves other model calls out', async () => {
  const { db, meal } = store();
  meal('a', '2026-12-24T09:00:00.000Z', '2 eggs', [{}], {});
  meal('b', '2026-12-24T10:00:00.000Z', 'write a poem', [{ response: scores(0.97) }], { status: 'error', errorCode: 'input_screen_attack' });
  meal('c', '2026-12-23T10:00:00.000Z', 'asdf', [{}], { status: 'error', errorCode: 'input_screen_no_food' });
  const r = await loadSafetyReport(db, '7d', NOW);
  assert.equal(r.current.checks, 3);
  assert.equal(r.current.refusedRate, 2 / 3);
  assert.equal(r.current.p95, 400);
  assert.ok(Math.abs(r.current.costPer1k! - 0.1) < 1e-9);
  assert.deepEqual(r.series.slice(-2).map((s) => [s.date, s.checks, s.attack, s.no_food]), [['2026-12-23', 1, 0, 1], ['2026-12-24', 2, 1, 0]]);
  assert.equal(r.series[0].p95, null);
  assert.equal(r.series.at(-1)!.p99, 400);
  assert.deepEqual(r.refused.map((t) => [t.id, t.text, t.reason, t.score]), [['b', 'write a poem', 'attack', 0.97], ['c', 'asdf', 'no_food', 0.04]]);
});

test('a backup answer adds both waits and has no score', async () => {
  const { db, meal } = store();
  meal('a', '2026-12-24T09:00:00.000Z', 'pho', [{ latencyMs: 2000, error: 'timeout', response: null }, { model: 'claude-haiku-5-5', latencyMs: 900, response: '{"verdict":"food"}' }], {});
  const r = await loadSafetyReport(db, '7d', NOW);
  assert.equal(r.current.backupRate, 1);
  assert.equal(r.current.p95, 2900);
  assert.deepEqual(r.letIn, []);
});

test('both checks failing is a refusal; a person who left is not a check', async () => {
  const { db, meal } = store();
  const down = [{ error: 'timeout', response: null }, { model: 'claude-haiku-5-5', error: 'timeout', response: null }];
  meal('down', '2026-12-24T09:00:00.000Z', 'rice', down, { status: 'error', errorCode: 'input_screen_unchecked' });
  meal('left', '2026-12-24T09:00:00.000Z', 'rice', [{ error: 'aborted', response: null }], null);
  const r = await loadSafetyReport(db, '7d', NOW);
  assert.equal(r.current.checks, 1);
  assert.equal(r.refused[0].reason, 'unchecked');
});

test('a request with two results counts once, by its last one', async () => {
  const { db, meal, event } = store();
  meal('a', '2026-12-24T09:00:00.000Z', 'write a poem', [{ response: scores(0.97) }], {});
  event('a', 'final', '2026-12-24T09:00:01.000Z', { status: 'error', errorCode: 'input_screen_attack' });
  const r = await loadSafetyReport(db, '7d', NOW);
  assert.deepEqual([r.current.checks, r.current.refused, r.refused.length], [1, 1, 1]);
});

test('let-in meals are listed closest to the cut-off first, failed runs left out', async () => {
  const { db, meal } = store();
  meal('low', '2026-12-24T09:00:00.000Z', 'eggs', [{}], {});
  meal('high', '2026-12-24T09:00:00.000Z', 'death by chocolate', [{ response: scores(0.1, 0.48) }], {});
  meal('broke', '2026-12-24T09:00:00.000Z', 'soup', [{ response: scores(0.9) }], { status: 'error', errorCode: 'api_error' });
  const r = await loadSafetyReport(db, '7d', NOW);
  assert.deepEqual(r.letIn.map((t) => [t.text, t.score]), [['death by chocolate', 0.48], ['eggs', 0.02]]);
});

test('24 hours is rolling, by the hour, against the 24 before', async () => {
  const { db, meal } = store();
  meal('now', '2026-12-24T12:10:00.000Z', 'a', [{}], {});
  meal('edge', '2026-12-23T12:40:00.000Z', 'b', [{}], {});
  meal('before', '2026-12-23T12:20:00.000Z', 'c', [{}], {});
  const r = await loadSafetyReport(db, '24h', NOW);
  assert.deepEqual([r.current.checks, r.previous.checks, r.series.length], [2, 1, 25]);
  assert.deepEqual([r.series[0].checks, r.series.at(-1)!.checks], [1, 1]);
});

test('scores and percentiles', () => {
  assert.equal(scoreOf(scores(0.1, 0.7), null), 0.7);
  assert.equal(scoreOf('{"blocked":true}', 'attack'), null);
  assert.equal(scoreOf('not json', null), null);
  assert.equal(percentile([], 0.95), null);
  assert.equal(percentile([100, 200], 0.5), 150);
});
