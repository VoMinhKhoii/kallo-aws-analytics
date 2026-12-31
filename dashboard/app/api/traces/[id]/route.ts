import { z } from 'zod';
import { authorizeRequest } from '@/lib/auth';
import { withAdminDb } from '@/lib/admin/db/client';
import { logDbFailure } from '@/lib/admin/db/errors';
import { loadTrace, graphDetail, traceCacheControl, captureIncomplete } from '@/lib/traces/detail';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200, cache = 'no-store') => Response.json(data, { status, headers: { 'Cache-Control': cache } });
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  const parsed = z.string().uuid().safeParse((await context.params).id);
  if (!parsed.success) return json({ error: 'Invalid trace ID.' }, 400);
  try {
    const detail = await withAdminDb(db => loadTrace(db, parsed.data));
    if (!detail) return json({ error: 'Trace not found.' }, 404);
    return json(graphDetail(detail), 200, traceCacheControl(detail.status, new URL(request.url).searchParams.get('refresh') === '1', captureIncomplete(detail)));
  } catch (error) { logDbFailure('[traces] Detail', error); return json({ error: 'Trace could not be loaded.' }, 502); }
}
