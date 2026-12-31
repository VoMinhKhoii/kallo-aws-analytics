import { sql } from 'drizzle-orm';
import { authorizeRequest } from '@/lib/auth';
import { withAdminRead } from '@/lib/admin/db/client';
import { logDbFailure } from '@/lib/admin/db/errors';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const access = authorizeRequest(request);
  if ('response' in access) return access.response;
  try { await withAdminRead(db => db.execute(sql`SELECT 1`)); return Response.json({ ok: true, authMode: 'production database' }); }
  catch (error) { logDbFailure('[admin/status] Check', error); return Response.json({ ok: false, reason: 'Production database is unavailable' }); }
}
