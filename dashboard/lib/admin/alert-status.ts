import 'server-only';
import { aggregateCache } from './cache';
import { googleAccessToken } from './cloud-monitoring';

export interface AlertStatus { name: string; firingSince: string | null }
interface Policy { name: string; displayName: string; enabled?: boolean }
interface Alert { openTime?: string; policy?: { name?: string } }

export async function getAlertStatus(refresh = false): Promise<AlertStatus[]> {
  return (await aggregateCache.get('alert-status:v1', 60000, collectAlertStatus, refresh)).value;
}

async function collectAlertStatus(): Promise<AlertStatus[]> {
  const token = await googleAccessToken();
  const project = process.env.GCP_PROJECT_ID || 'cal-487315';
  async function read<T>(path: string): Promise<T> {
    const r = await fetch(`https://monitoring.googleapis.com/v3/projects/${project}/${path}`, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    if (!r.ok) throw new Error('Google Monitoring could not read alerts.');
    return await r.json() as T;
  }
  const [{ alertPolicies = [] }, { alerts = [] }] = await Promise.all([
    read<{ alertPolicies?: Policy[] }>('alertPolicies?pageSize=100'),
    read<{ alerts?: Alert[] }>(`alerts?pageSize=100&filter=${encodeURIComponent('state="OPEN"')}`),
  ]);
  return alertPolicies.filter(p => p.enabled !== false).map(p => ({
    name: p.displayName,
    firingSince: alerts.filter(a => a.policy?.name === p.name).map(a => a.openTime ?? '').sort()[0] || null,
  })).sort((a, b) => Number(!a.firingSince) - Number(!b.firingSince) || a.name.localeCompare(b.name));
}
