import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { AppDb } from '../../admin/db/client';
import { normalizeSqlRows, resolveSqlAudience, singleStatement, wrapAudienceQuery } from '../sql-audience';
import { SQL_PRESETS } from '../sql-presets';
import { TEMPLATES } from '../snippets';
import { EmailError, audienceSchema, describeAudience } from '../input';
import { resolveAudience } from '../audience';

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

function rowsShape(db: ReturnType<typeof drizzle>): AppDb {
  return new Proxy(db, {
    get(t, k) {
      if (k === 'execute') return async (...a: unknown[]) => (await (t.execute as Function).apply(t, a)).rows;
      if (k === 'transaction') return (fn: (tx: AppDb) => Promise<unknown>) => t.transaction(tx => fn(rowsShape(tx as unknown as ReturnType<typeof drizzle>)));
      const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v;
    },
  }) as unknown as AppDb;
}

async function fixture() {
  const pg = new PGlite();
  await pg.exec(`
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz, deleted_at timestamptz, is_anonymous boolean DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.user_profiles (user_id uuid PRIMARY KEY, preferred_locale text, time_zone text);
    CREATE TABLE public.public_profiles (user_id uuid PRIMARY KEY, display_name text);
    CREATE TABLE public.meals (id serial PRIMARY KEY, user_id uuid, logged_at timestamptz NOT NULL, is_backfilled boolean DEFAULT false);
    CREATE TABLE public.friendships (requested_by uuid, status text, accepted_at timestamptz);
    CREATE TABLE public.waitlist_signups (id serial PRIMARY KEY, email text NOT NULL, locale text NOT NULL, source text, confirmed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.launch_participants (user_id uuid PRIMARY KEY, lucky_number smallint CHECK (lucky_number BETWEEN 1 AND 999), from_waitlist boolean, enrolled_at timestamptz DEFAULT now(), welcome_email_sent_at timestamptz, prize_granted_at timestamptz, prize_granted_by_email text, prize_email_sent_at timestamptz);
    CREATE TABLE public.launch_missions (id serial PRIMARY KEY, user_id uuid, kind text, status text, starts_at timestamptz, ends_at timestamptz, completed_at timestamptz, reminder_email_sent_at timestamptz, completion_email_sent_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE TABLE public.writes (n int);
    CREATE FUNCTION public.sneaky() RETURNS int LANGUAGE sql AS $$ INSERT INTO public.writes VALUES (1) RETURNING n $$;
    INSERT INTO auth.users (id, email, email_confirmed_at, deleted_at, is_anonymous, created_at) VALUES
      ('${id(1)}', 'Old.EN@Example.test', now(), NULL, false, now() - interval '90 days'),
      ('${id(2)}', 'new.vi@example.test', now(), NULL, false, now() - interval '2 days'),
      ('${id(3)}', 'waiter@example.test', now(), NULL, false, now() - interval '20 days'),
      ('${id(4)}', 'unconfirmed@example.test', NULL, NULL, false, now() - interval '1 day'),
      ('${id(5)}', 'deleted@example.test', now(), now(), false, now() - interval '1 day'),
      ('${id(6)}', NULL, NULL, NULL, true, now() - interval '1 day');
    INSERT INTO public.user_profiles (user_id, preferred_locale) VALUES ('${id(1)}', 'en'), ('${id(2)}', 'vi');
    INSERT INTO public.public_profiles VALUES ('${id(2)}', 'Mai');
    INSERT INTO public.meals (user_id, logged_at) VALUES ('${id(1)}', now() - interval '60 days'), ('${id(3)}', now() - interval '1 day');
    INSERT INTO public.waitlist_signups (email, locale, confirmed_at) VALUES
      ('waiter@example.test', 'vi', now()), ('nobody@example.test', 'en', now()), ('unconfirmed@example.test', 'vi', now()), ('pending@example.test', 'en', NULL);
    INSERT INTO public.launch_participants (user_id, lucky_number, from_waitlist) VALUES ('${id(1)}', 42, false), ('${id(2)}', 42, false), ('${id(3)}', 7, true), ('${id(5)}', 42, false);
    INSERT INTO public.launch_missions (user_id, kind, status) VALUES ('${id(1)}', 'log_meals', 'pending'), ('${id(2)}', 'log_meals', 'completed'), ('${id(3)}', 'log_meals', 'failed'), ('${id(3)}', 'invite_friends', 'pending');
  `);
  return { pg, db: rowsShape(drizzle(pg)) };
}

test('only one statement gets through: semicolons in strings, names, comments and dollar quotes do not count', () => {
  assert.equal(singleStatement('  SELECT 1;  '), 'SELECT 1');
  assert.equal(singleStatement('SELECT 1;; -- done\n'), 'SELECT 1');
  assert.equal(singleStatement(`SELECT ';' AS "a;b", E'it\\'s; fine' /* ; */ -- ;\nFROM t`), `SELECT ';' AS "a;b", E'it\\'s; fine' /* ; */ -- ;\nFROM t`);
  assert.equal(singleStatement('SELECT $x$ ; $x$, $$;$$, $1'), 'SELECT $x$ ; $x$, $$;$$, $1');
  assert.equal(singleStatement('-- hi\nWITH a AS (SELECT 1) SELECT * FROM a'), '-- hi\nWITH a AS (SELECT 1) SELECT * FROM a');
  for (const bad of ['SELECT 1; DELETE FROM auth.users', 'SELECT 1; SELECT 2;', "SELECT 'x'; DROP TABLE t", 'SELECT 1 /* ok */; COMMIT', 'SELECT 1 -- x\r; COMMIT']) assert.throws(() => singleStatement(bad), /Write one query/, bad);
  for (const bad of ['DELETE FROM auth.users', 'update t set a = 1', 'BEGIN', 'COMMIT; SELECT 1']) assert.throws(() => singleStatement(bad), EmailError, bad);
  assert.throws(() => singleStatement(' ; -- nothing'), /Write a query/);
});

test('the founder query runs as a capped subquery with the cap bound as a parameter, so Postgres itself refuses a second statement', async () => {
  const render = (query: string, limit: number) => new PgDialect().sqlToQuery(wrapAudienceQuery(query, limit));
  const capped = render('SELECT 1 -- trailing comment', 20_001);
  assert.deepEqual([capped.sql, capped.params], ['SELECT to_jsonb(q) AS r FROM (\nSELECT 1 -- trailing comment\n) AS q LIMIT $1', [20_001]]);
  const { pg } = await fixture();
  const smuggled = render('SELECT 1) AS q; INSERT INTO public.writes VALUES (1); SELECT to_jsonb(q) FROM (SELECT 1', 10);
  await assert.rejects(pg.query(smuggled.sql, smuggled.params), /multiple commands/);
});

test('the weekly lucky number email goes only to people who have a number', async () => {
  const { pg, db } = await fixture();
  await pg.query(`DELETE FROM public.launch_participants WHERE user_id = '${id(2)}'`);
  const { audience } = TEMPLATES.find(t => t.id === 'lucky-number')!;
  assert.equal(audience?.kind, 'sql');
  const reached = await resolveSqlAudience(db, (audience as { sql: string }).sql, 100);
  assert.deepEqual(reached.map(r => r.email).sort(), ['old.en@example.test', 'waiter@example.test']);
});

test('rows are lowercased, trimmed, validated and deduplicated with the first row winning', () => {
  const out = normalizeSqlRows([
    { email: '  Mai@Example.TEST ', locale: 'vi', name: '  Mai  Tran ', user_id: id(2).toUpperCase() },
    { email: 'mai@example.test', locale: 'en', name: 'Second' },
    { email: 'no-at-sign', locale: 'vi' },
    { email: '', locale: 'vi' },
    { email: null },
    { email: 42 },
    { email: 'b@example.test', locale: 'fr', name: '', user_id: 'not-a-uuid' },
    { email: 'c@example.test', locale: ' VI ' },
  ]);
  assert.deepEqual(out, [
    { email: 'mai@example.test', userId: id(2), name: 'Mai Tran', locale: 'vi' },
    { email: 'b@example.test', userId: null, name: null, locale: 'en' },
    { email: 'c@example.test', userId: null, name: null, locale: 'vi' },
  ]);
  assert.deepEqual(normalizeSqlRows([]), []);
  assert.throws(() => normalizeSqlRows([{ mail: 'a@example.test' }]), /column named email/);
});

test('a SQL audience runs read-only with a statement timeout, refuses writes, caps its size and shows Postgres errors', async () => {
  const { pg, db } = await fixture();
  const [row] = await resolveSqlAudience(db, `SELECT 'x@example.test' AS email, current_setting('transaction_read_only') || ' ' || current_setting('statement_timeout') AS name;`, 10);
  assert.equal(row.name, 'on 15s');
  await assert.rejects(resolveSqlAudience(db, 'SELECT email, public.sneaky() AS n FROM public.waitlist_signups', 10), /can only read/);
  assert.equal((await pg.query<{ n: number }>('SELECT count(*)::int AS n FROM public.writes')).rows[0].n, 0);
  await assert.rejects(resolveSqlAudience(db, 'SELECT email FROM public.waitlist_signups', 3), /over 3 people/);
  assert.equal((await resolveSqlAudience(db, 'SELECT email FROM public.waitlist_signups', 4)).length, 4);
  await assert.rejects(resolveSqlAudience(db, 'SELECT email FROM public.nope', 10), (e: Error) => e instanceof EmailError && /^The query failed: relation "public.nope" does not exist/.test(e.message));
  await assert.rejects(resolveSqlAudience(db, 'SELECT 1; DELETE FROM auth.users', 10), /Write one query/);
  assert.equal((await pg.query<{ n: number }>('SELECT count(*)::int AS n FROM auth.users')).rows[0].n, 6);
});

test('the sql audience kind goes through resolveAudience and describes itself by name or first line', async () => {
  const { db } = await fixture();
  const a = audienceSchema.parse({ kind: 'sql', sql: '  SELECT email, locale FROM public.waitlist_signups WHERE confirmed_at IS NOT NULL  ' });
  assert.deepEqual((await resolveAudience(db, a)).map(r => `${r.email}:${r.locale}`), ['waiter@example.test:vi', 'nobody@example.test:en', 'unconfirmed@example.test:vi']);
  assert.equal(describeAudience(a), 'SQL: SELECT email, locale FROM public.waitlist_signups WHERE confirmed_at IS NOT NULL');
  assert.equal(describeAudience({ kind: 'sql', sql: '-- note\n\nSELECT 1', label: 'Confirmed waitlist' }), 'SQL: Confirmed waitlist');
  assert.equal(describeAudience({ kind: 'sql', sql: '-- note\n\nSELECT email FROM x' }), 'SQL: SELECT email FROM x');
});

test('every preset is a single SELECT that runs, and none reaches deleted, anonymous or unconfirmed accounts', async () => {
  const { db, pg } = await fixture();
  const got: Record<string, string[]> = {};
  for (const p of SQL_PRESETS) {
    assert.equal(singleStatement(p.sql), p.sql.trim(), p.id);
    got[p.id] = (await resolveSqlAudience(db, p.sql, 1000)).map(r => r.email);
    for (const bad of ['unconfirmed@example.test', 'deleted@example.test']) if (!p.id.startsWith('waitlist')) assert.ok(!got[p.id].includes(bad), `${p.id} reached ${bad}`);
  }
  assert.deepEqual(got, {
    'waitlist': ['waiter@example.test', 'nobody@example.test', 'unconfirmed@example.test'],
    'waitlist-no-account': ['nobody@example.test', 'unconfirmed@example.test'],
    'waitlist-with-account': ['waiter@example.test'],
    'accounts': ['old.en@example.test', 'waiter@example.test', 'new.vi@example.test'],
    'never-logged': ['new.vi@example.test'],
    'new-7-days': ['new.vi@example.test'],
    'no-meal-30-days': ['old.en@example.test', 'new.vi@example.test'],
    'lucky-numbers': ['old.en@example.test', 'waiter@example.test', 'new.vi@example.test'],
    'mission-pending': ['old.en@example.test'],
    'mission-failed': ['waiter@example.test'],
    'mission-completed': ['new.vi@example.test'],
    'lucky-number': ['old.en@example.test', 'new.vi@example.test'],
    'vietnamese': ['new.vi@example.test'],
    'english': ['old.en@example.test', 'waiter@example.test'],
    'accounts-not-waitlist': ['old.en@example.test', 'new.vi@example.test'],
  });
  const vi = await resolveSqlAudience(db, SQL_PRESETS.find(p => p.id === 'waitlist-with-account')!.sql, 1000);
  assert.deepEqual(vi[0], { email: 'waiter@example.test', userId: id(3), name: null, locale: 'vi' }, 'no app language falls back to the waitlist one');
  await pg.exec(`INSERT INTO public.user_profiles (user_id, preferred_locale) VALUES ('${id(3)}', 'en');
    INSERT INTO public.public_profiles VALUES ('${id(3)}', 'Minh Khôi');`);
  const list = await resolveSqlAudience(db, SQL_PRESETS.find(p => p.id === 'waitlist')!.sql, 1000);
  assert.deepEqual(list[0], { email: 'waiter@example.test', userId: id(3), name: 'Minh Khôi', locale: 'en' });
  assert.deepEqual(list[2], { email: 'unconfirmed@example.test', userId: null, name: null, locale: 'vi' });
});
