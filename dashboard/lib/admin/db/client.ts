import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export type AppDb = PostgresJsDatabase;

// Workers always go through Hyperdrive, which owns the database password and the
// reusable connections. DATABASE_URL is only for next dev, scripts and tests.
function connect() {
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers') {
    const url = getCloudflareContext().env.HYPERDRIVE?.connectionString;
    if (!url) throw new Error('HYPERDRIVE is not bound to this Worker.');
    return postgres(url, { max: 1, prepare: true, connect_timeout: 5 });
  }
  if (!process.env.DATABASE_URL) throw new Error('Admin database is not configured.');
  return postgres(process.env.DATABASE_URL, { max: 1, prepare: false, connect_timeout: 10, idle_timeout: 5 });
}

/**
 * Writes, and reads that wait on other services between queries. Hyperdrive
 * takes its connection back after each query, so a slow wait never holds one.
 */
export async function withAdminDb<T>(run: (db: AppDb) => Promise<T>): Promise<T> {
  // Worker sockets belong to the request that opened them; never keep the client.
  const client = connect();
  try { return await run(drizzle(client)); }
  finally { await client.end({ timeout: 1 }); }
}

/** Reads: one read-only transaction with a statement timeout. */
export function withAdminRead<T>(read: (db: AppDb) => Promise<T>, { timeoutMs = 8000 } = {}): Promise<T> {
  return withAdminDb(db => db.transaction(async tx => {
    // Hyperdrive does not forward statement_timeout from the startup packet.
    await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${Math.floor(timeoutMs)}`));
    return read(tx);
  }, { accessMode: 'read only' }));
}
