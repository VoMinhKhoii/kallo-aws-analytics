import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { connectAdminDb, type AppDb } from './client';

// Keep next dev and Node on DATABASE_URL. The local Wrangler binding is a placeholder.
function pooledUrl() {
  if (typeof navigator === 'undefined' || navigator.userAgent !== 'Cloudflare-Workers') return;
  return getCloudflareContext().env.HYPERDRIVE?.connectionString;
}

export async function withAdminRead<T>(read: (db: AppDb) => Promise<T>): Promise<T> {
  const url = pooledUrl();
  if (!url) {
    const connection = connectAdminDb({ statementTimeoutMs: 8000 });
    try { return await read(connection.db); }
    finally { await connection.close(); }
  }

  // Only Hyperdrive owns reusable connections. Worker sockets belong to this request.
  const client = postgres(url, { max: 1, prepare: true, connect_timeout: 5 });
  try {
    return await drizzle(client).transaction(async tx => {
      // Hyperdrive does not forward statement_timeout from the startup packet.
      await tx.execute(sql`SET LOCAL statement_timeout = '8s'`);
      return read(tx);
    }, { accessMode: 'read only' });
  } finally {
    await client.end({ timeout: 1 });
  }
}
