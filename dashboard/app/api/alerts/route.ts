import { getAlertStatus } from '@/lib/admin/alert-status';
import { authorizeRequest } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const access = authorizeRequest(request);
  if ('response' in access) return access.response;
  try {
    const refresh = new URL(request.url).searchParams.get('refresh') === '1';
    return Response.json({ alerts: await getAlertStatus(refresh) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (reason) {
    return Response.json({ error: reason instanceof Error ? reason.message : 'Alerts could not be read.' }, { status: 502 });
  }
}
