import 'server-only';
import { createSign } from 'node:crypto';
import { aggregateCache } from './cache';
import type { CloudMonitoringResponse, CloudRunSystemPoint } from '@/app/lib/types';
const cachedTokens = new Map<string, { value: string; expires: number }>();

export async function googleAccessToken(scope = 'https://www.googleapis.com/auth/monitoring.read', signal?: AbortSignal) {
  const cachedToken = cachedTokens.get(scope);
  if (cachedToken && cachedToken.expires > Date.now()) return cachedToken.value;
  const credentials = JSON.parse(process.env.GOOGLE_MONITORING_CREDENTIALS || '{}') as { client_email?: string; private_key?: string };
  if (!credentials.client_email || !credentials.private_key) throw new Error('Google Monitoring reader is not configured.');
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iss: credentials.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const signature = createSign('RSA-SHA256').update(claims).sign(credentials.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: claims + '.' + signature }) });
  const body = await r.json() as { access_token?: string };
  if (!r.ok || !body.access_token) throw new Error('Google rejected the Monitoring reader credentials.');
  cachedTokens.set(scope, { value: body.access_token, expires: Date.now() + 3300 * 1000 });
  return body.access_token;
}
const CLIENT_LATENCY_METRIC = 'logging.googleapis.com/user/kallo_client_latency';
type GoogleValue = { doubleValue?: number; int64Value?: string; distributionValue?: { count?: string } };
interface GoogleSeries { metric?: { labels?: Record<string,string> }; points?: { interval: { endTime: string }; value: GoogleValue }[] }
type Query = { metric: string; aligner: string; reducer: string; groupBy?: string; scope?: 'interval' | 'window' };
type Writer = (row: CloudRunSystemPoint, value: GoogleValue, labels: Record<string,string>) => boolean;
const clients = { Dart: 'mobile', Mozilla: 'web' } as const;

export async function getDirectMonitoring(from: string, to: string, refresh = false, role = "founder"): Promise<CloudMonitoringResponse> {
  return (await aggregateCache.get(`monitoring:v3:${role}:${from}:${to}`, 300000, () => collectMonitoring(from, to), refresh)).value;
}
async function collectMonitoring(from: string, to: string): Promise<CloudMonitoringResponse> {
  const token = await googleAccessToken();
  const project = process.env.GCP_PROJECT_ID || 'cal-487315';
  const service = process.env.GCP_CLOUD_RUN_SERVICE || 'kallo-prod';
  const location = process.env.GCP_CLOUD_RUN_LOCATION || 'asia-southeast1';
  const hourly=from.includes('T');
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  const alignment = hourly ? 3600 : days <= 7 ? 3600 : days <= 30 ? 21600 : 86400;
  const end = new Date(Math.min(Date.parse(to) + (hourly ? 0 : 86400000), Date.now())).toISOString();
  const start = hourly ? from : from + 'T00:00:00Z';
  // Include the partial final day and respect Monitoring's 60-second minimum.
  const windowSeconds = Math.max(60, Math.ceil((Date.parse(end) - Date.parse(start)) / 1000));
  const rows = new Map<string, CloudRunSystemPoint>();
  const windowRows = new Map<string, CloudRunSystemPoint>();
  async function eachPoint({ metric, aligner, reducer, groupBy, scope }: Query, write: Writer) {
    const period = scope === 'window' ? windowSeconds : alignment;
    const destination = scope === 'window' ? windowRows : rows;
    const params = new URLSearchParams({ filter: `metric.type = "${metric}" AND resource.type = "cloud_run_revision" AND resource.labels.service_name = "${service}" AND resource.labels.location = "${location}"`, 'interval.startTime': start, 'interval.endTime': end, view: 'FULL', 'aggregation.alignmentPeriod': period + 's', 'aggregation.perSeriesAligner': aligner, 'aggregation.crossSeriesReducer': reducer, pageSize: '10000' });
    if (groupBy) params.append('aggregation.groupByFields', 'metric.labels.' + groupBy);
    do {
      const r = await fetch(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${params}`, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
      if (!r.ok) throw new Error('Google Monitoring could not read ' + metric + '.');
      const body = await r.json() as { timeSeries?: GoogleSeries[]; nextPageToken?: string };
      for (const series of body.timeSeries || []) for (const point of series.points || []) {
        // All window reducers describe the same interval, regardless of timestamp formatting.
        const timestamp = destination === windowRows ? end : point.interval.endTime;
        const row = destination.get(timestamp) || { timestamp };
        if (write(row, point.value, series.metric?.labels ?? {})) destination.set(timestamp, row);
      }
      if (!body.nextPageToken) break;
      params.set('pageToken', body.nextPageToken);
    } while (true);
  }

  function collect(field: Exclude<keyof CloudRunSystemPoint, 'timestamp'>, metric: string, aligner: string, reducer: string, scope?: Query['scope']) {
    return eachPoint({metric, aligner, reducer, scope}, (row, value) => {
      row[field] = Number(value.doubleValue ?? value.int64Value ?? 0);
      return true;
    });
  }

  function clientLatency(stat: 50 | 95 | 99 | 'count', scope: Query['scope'] = 'interval') {
    const reducer = stat === 'count' ? 'REDUCE_SUM' : `REDUCE_PERCENTILE_${stat}`;
    return eachPoint({metric: CLIENT_LATENCY_METRIC, aligner: 'ALIGN_SUM', reducer, groupBy: 'client_family', scope}, (row, value, labels) => {
      const family = labels.client_family;
      if (family !== 'Dart' && family !== 'Mozilla') return false;
      const prefix = clients[family];
      if (stat === 'count') {
        const count = Number(value.distributionValue?.count);
        if (!Number.isFinite(count)) return false;
        row[`${prefix}_request_count`] = count;
      } else {
        if (value.doubleValue == null || !Number.isFinite(value.doubleValue)) return false;
        row[`${prefix}_p${stat}_ms`] = value.doubleValue * 1000;
      }
      return true;
    }).catch(() => undefined); // Older projects may lack this metric.
  }

  await Promise.all([
    ...([95,99] as const).map(n => collect(`p${n}_ms`,'run.googleapis.com/request_latencies','ALIGN_SUM',`REDUCE_PERCENTILE_${n}`,'window')),
    ...([50,95,99] as const).map(n => collect(`p${n}_ms`,'run.googleapis.com/request_latencies','ALIGN_SUM',`REDUCE_PERCENTILE_${n}`)),
    clientLatency(95, 'window'), clientLatency(99, 'window'),
    clientLatency(50), clientLatency(95), clientLatency(99), clientLatency('count'),
    eachPoint({metric: 'run.googleapis.com/request_count', aligner: 'ALIGN_SUM', reducer: 'REDUCE_SUM', groupBy: 'response_code_class'}, (row, value, labels) => {
      const count = Number(value.doubleValue ?? value.int64Value ?? 0);
      row.request_count = (row.request_count ?? 0) + count;
      if (labels.response_code_class?.startsWith('5')) row.error_count = (row.error_count ?? 0) + count;
      return true;
    }),
    collect('startup_p95_ms','run.googleapis.com/container/startup_latencies','ALIGN_SUM','REDUCE_PERCENTILE_95'),
    collect('cpu_p95','run.googleapis.com/container/cpu/utilizations','ALIGN_SUM','REDUCE_PERCENTILE_95'),
    collect('memory_p95','run.googleapis.com/container/memory/utilizations','ALIGN_SUM','REDUCE_PERCENTILE_95'),
    collect('instances','run.googleapis.com/container/instance_count','ALIGN_MEAN','REDUCE_SUM'),
  ]);
  const window = windowRows.get(end);
  return {
    source: 'google-cloud-monitoring', delivery_source: 'cloudflare-direct', project, service, location,
    from, to, alignment_seconds: alignment, collected_at: new Date().toISOString(),
    window_p95_ms: window?.p95_ms ?? null,
    window_p99_ms: window?.p99_ms ?? null,
    window_mobile_p95_ms: window?.mobile_p95_ms ?? null,
    window_mobile_p99_ms: window?.mobile_p99_ms ?? null,
    window_web_p95_ms: window?.web_p95_ms ?? null,
    window_web_p99_ms: window?.web_p99_ms ?? null,
    series: [...rows.values()].sort((a,b) => a.timestamp.localeCompare(b.timestamp)).map(row => ({ ...row, error_count: row.error_count || 0, error_rate: row.request_count ? (row.error_count || 0) / row.request_count : 0 })),
  };
}
