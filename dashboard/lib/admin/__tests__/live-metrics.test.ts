import test from 'node:test';
import assert from 'node:assert/strict';
import { getLiveMetrics } from '../live-metrics';
import { database, logged } from '../db/__tests__/serve';

test('one failed metric leaves the others readable', async t => {
  await database(t, `CREATE SCHEMA analytics; CREATE TABLE analytics.v_meals (logged_at timestamptz, user_hash text);`);
  const lines = logged(t);
  const { data, errors } = await getLiveMetrics(['ai_model_window', 'dau_wau'], '2026-12-01', '2026-12-02');
  assert.ok(errors.ai_model_window);
  assert.equal(data.dau_wau?.length, 2);
  assert.match(lines.join('\n'), /\[metrics\] ai_model_window failed 42P01/);
});
