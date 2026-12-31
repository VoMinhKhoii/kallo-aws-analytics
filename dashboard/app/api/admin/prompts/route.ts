import { z } from 'zod';
import { authorizeRequest } from '@/lib/auth';
import { withAdminRead } from '@/lib/admin/db/client';
import { logDbFailure } from '@/lib/admin/db/errors';
import { listPrompts, promptHistory } from '@/lib/prompts/catalog';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
// Prompt names look like `decomposition-grounded:global`.
const promptName = z.string().min(1).max(120).regex(/^[a-z0-9][a-z0-9:_-]*$/i);

export async function GET(request: Request) {
  const access = authorizeRequest(request, { role: 'founder' });
  if ('response' in access) return access.response;
  const raw = new URL(request.url).searchParams.get('name');
  const name = raw == null ? null : promptName.safeParse(raw);
  if (name && !name.success) return json({ error: 'Invalid prompt name.' }, 400);
  try {
    if (!name) return json({ prompts: await withAdminRead(listPrompts) });
    const versions = await withAdminRead(db => promptHistory(db, name.data));
    return versions.length ? json({ name: name.data, versions }) : json({ error: 'Prompt not found.' }, 404);
  } catch (error) { logDbFailure('[admin/prompts] Read', error); return json({ error: 'Prompts could not be loaded.' }, 502); }
}
