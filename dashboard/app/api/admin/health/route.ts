import { authorizeRequest } from '@/lib/auth';
import { withAdminRead } from '@/lib/admin/db/client';
import { logDbFailure } from '@/lib/admin/db/errors';
import { loadPipelineHealth } from '@/lib/admin/health';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Founder only: error samples are raw exception text from the pipeline.
export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  try { return json(await withAdminRead(loadPipelineHealth)); }
  catch (error) { logDbFailure('[admin/health] Read', error); return json({ error: 'Pipeline health could not be loaded.' }, 502); }
}
