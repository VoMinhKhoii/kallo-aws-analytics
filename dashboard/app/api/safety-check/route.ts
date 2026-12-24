import { aggregateCache } from '@/lib/admin/cache';
import { authorizeRequest } from '@/lib/auth';
import { loadSafetyReport } from '@/lib/safety-check/report';
import { traceStore } from '@/lib/traces/d1';
import { WINDOWS, type Window } from '@/lib/windows';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Founder only: the lists hold what people typed.
export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  const params = new URL(request.url).searchParams;
  const window = params.get('w') as Window;
  if (!WINDOWS.includes(window)) return json({ error: 'Invalid date window.' }, 400);
  try {
    const { value } = await aggregateCache.get(`safety-check:v1:${window}`, 60000, async () => {
      const db = await traceStore();
      if (!db) throw new Error('The trace store is not bound.');
      return loadSafetyReport(db, window);
    }, params.get('refresh') === '1');
    return json(value);
  } catch (e) {
    console.error('[safety-check] Read failed', e instanceof Error ? e.message : String(e));
    return json({ error: 'Safety check results could not be loaded.' }, 502);
  }
}
