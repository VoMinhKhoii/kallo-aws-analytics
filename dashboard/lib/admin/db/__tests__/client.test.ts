import test from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { withAdminDb, withAdminRead } from '../client';
import { logFailure, postgresError } from '../errors';
import { database, logged } from './serve';

test('reads cannot write, and their settings never outlive the read', async t => {
  const pg = await database(t, 'CREATE TABLE notes (body text)');
  await assert.rejects(withAdminRead(db => db.execute(sql`INSERT INTO notes VALUES ('no')`)), e => postgresError(e)?.code === '25006');
  const inside = await withAdminRead(async db => (await db.execute(sql`SELECT current_setting('statement_timeout') AS timeout, current_setting('transaction_read_only') AS read_only`))[0], { timeoutMs: 20_000 });
  assert.deepEqual({ ...inside }, { timeout: '20s', read_only: 'on' });
  // The pool hands this same session to the next caller, so nothing may stick to it.
  const { rows } = await pg.query(`SELECT current_setting('statement_timeout') AS timeout, current_setting('default_transaction_read_only') AS read_only`);
  assert.deepEqual(rows[0], { timeout: '0', read_only: 'off' });
  await withAdminDb(db => db.execute(sql`INSERT INTO notes VALUES ('yes')`));
  assert.equal((await pg.query('SELECT * FROM notes')).rows.length, 1);
});

test('a failure logs the database reason without the query or its values', async t => {
  await database(t);
  const lines = logged(t);
  await assert.rejects(withAdminDb(db => db.execute(sql`INSERT INTO missing VALUES (${'ana@example.test'})`)), e => { logFailure('[test] Save', e); return true; });
  assert.deepEqual(lines, ['[test] Save failed 42P01 relation "missing" does not exist']);
});
