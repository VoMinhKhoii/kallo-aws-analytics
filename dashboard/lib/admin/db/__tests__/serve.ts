import { after, type TestContext } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { AppDb } from '../client';

const open = new Set<PGlite>();
after(() => Promise.all([...open].map(pg => pg.close())));

/**
 * Serves a PGlite database over the Postgres protocol, so tests run the same
 * driver as production. Closing `pg` also closes the client and the server; any
 * left open are closed when the file finishes.
 */
export async function serve(pg: PGlite, onQuery?: (query: string) => void): Promise<{ db: AppDb; url: string }> {
  const server = new PGLiteSocketServer({ db: pg, port: 0, host: '127.0.0.1', maxConnections: 10 });
  await server.start();
  const url = `postgres://postgres:postgres@${server.getServerConn()}/postgres`;
  const client = postgres(url, { max: 1, prepare: false });
  const close = pg.close.bind(pg);
  open.add(pg);
  pg.close = async () => { open.delete(pg); await client.end({ timeout: 1 }); await server.stop(); await close(); };
  return { db: drizzle(client, { logger: onQuery && { logQuery: onQuery } }), url };
}

/** Points DATABASE_URL, which withAdminDb uses outside Workers, at a fresh database. */
export async function database(t: TestContext, setup = '') {
  const pg = new PGlite();
  await pg.exec(setup);
  const { url } = await serve(pg);
  const before = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url;
  t.after(() => { if (before === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = before; });
  return pg;
}

/** Collects what the code under test logs with console.error. */
export function logged(t: TestContext) {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...parts: unknown[]) => { lines.push(parts.join(' ')); });
  return lines;
}
