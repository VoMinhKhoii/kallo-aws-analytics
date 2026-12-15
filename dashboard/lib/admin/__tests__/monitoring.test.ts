import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { getDirectMonitoring } from '../cloud-monitoring';

test('Monitoring preserves distribution weights and combines request/error counts', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-10-05T12:17:00.123Z'));
  const previousFetch = globalThis.fetch;
  const previousCredentials = process.env.GOOGLE_MONITORING_CREDENTIALS;
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type:'pkcs8', format:'pem' });
  process.env.GOOGLE_MONITORING_CREDENTIALS = JSON.stringify({ client_email:'reader@example.test',private_key:key });
  const calls: URL[] = [];
  const timestamp = '2026-10-04T12:00:00Z';
  const series = (value: number, code?: string) => ({ metric:{ labels:code ? { response_code_class:code } : {} },points:[{interval:{endTime:timestamp},value:{doubleValue:value}}] });
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'isolated-test-token'});
    calls.push(url);
    if (url.searchParams.get('filter')!.includes('request_count')) return Response.json({timeSeries:[series(7,'2xx'),series(3,'5xx')]});
    const full = Number(url.searchParams.get('aggregation.alignmentPeriod')!.slice(0,-1)) >= 86400;
    const reducer = url.searchParams.get('aggregation.crossSeriesReducer');
    const p95 = reducer === 'REDUCE_PERCENTILE_95';
    if (url.searchParams.get('filter')!.includes('kallo_client_latency')) {
      assert.deepEqual(url.searchParams.getAll('aggregation.groupByFields'), ['metric.labels.client_family']);
      const clientSeries = (family: string, seconds: number, count: string) => ({
        metric: {labels: {client_family: family}},
        points: [{
          interval: {endTime: full ? timestamp.replace('Z', '.000Z') : timestamp},
          value: reducer === 'REDUCE_SUM' ? {distributionValue: {count}} : {doubleValue: seconds},
        }],
      });
      return Response.json({timeSeries: [
        clientSeries('Dart', full ? (p95 ? .347 : .915) : .250, '3'),
        clientSeries('Mozilla', full ? (p95 ? .120 : .520) : .090, '5'),
        clientSeries('unknown', 9, '99'),
      ]});
    }
    if (full) return Response.json({timeSeries:[series(p95 ? 254 : 745)]});
    return Response.json({timeSeries:[series(100)]});
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousCredentials === undefined) delete (process.env as Record<string,string | undefined>).GOOGLE_MONITORING_CREDENTIALS;
    else process.env.GOOGLE_MONITORING_CREDENTIALS = previousCredentials;
  });
  const result = await getDirectMonitoring('2026-10-04','2026-10-04',true);
  // Twelve interval series plus four full-window percentiles.
  assert.equal(calls.length,16);
  for (const call of calls.filter(url => !url.searchParams.get('filter')!.includes('instance_count'))) {
    assert.equal(call.searchParams.get('aggregation.perSeriesAligner'),'ALIGN_SUM');
    assert.ok(call.searchParams.get('filter')!.includes('cloud_run_revision'));
  }
  for (const call of calls.filter(url => url.searchParams.get('filter')!.includes('request_latencies'))) {
    assert.match(call.searchParams.get('aggregation.crossSeriesReducer')!,/^REDUCE_PERCENTILE_(50|95|99)$/);
  }
  assert.equal(result.series.length,1);
  assert.equal(result.series[0].request_count,10);
  assert.equal(result.series[0].error_count,3);
  assert.equal(result.series[0].error_rate,0.3);
  assert.equal(result.series[0].mobile_p95_ms,250);
  assert.equal(result.series[0].web_p95_ms,90);
  assert.equal(result.series[0].mobile_request_count,3);
  assert.equal(result.series[0].web_request_count,5);
  assert.equal(result.window_web_p95_ms,120);
  assert.equal(result.window_web_p99_ms,520);
  calls.length=0;
  const rolling=await getDirectMonitoring('2026-10-03T12:17:00.000Z','2026-10-04T12:17:00.000Z',true);
  assert.equal(rolling.alignment_seconds,3600);
  assert.equal(rolling.window_web_p95_ms,120);
  assert.equal(rolling.window_p95_ms,254);assert.equal(rolling.window_p99_ms,745);
  assert.equal(rolling.window_mobile_p95_ms,347);assert.equal(rolling.window_mobile_p99_ms,915);
  assert.equal(calls.filter(c=>c.searchParams.get('aggregation.alignmentPeriod')==='3600s').length,12);
  assert.equal(calls.filter(c=>c.searchParams.get('aggregation.alignmentPeriod')==='86400s').length,4);
  for(const call of calls) {
    assert.equal(call.searchParams.get('interval.startTime'),'2026-10-03T12:17:00.000Z');
    assert.equal(call.searchParams.get('interval.endTime'),'2026-10-04T12:17:00.000Z');
    assert.ok(['3600s','86400s'].includes(call.searchParams.get('aggregation.alignmentPeriod')!));
  }
  for (const [from, days, interval] of [['2026-09-29', 7, 3600], ['2026-09-06', 30, 21600]] as const) {
    calls.length = 0;
    const result = await getDirectMonitoring(from, '2026-10-05', true);
    const period = (days - 1) * 86400 + 12 * 3600 + 17 * 60 + 1;
    assert.equal(calls.filter(c => c.searchParams.get('aggregation.alignmentPeriod') === period + 's').length, 4);
    assert.equal(calls.filter(c => c.searchParams.get('aggregation.alignmentPeriod') === interval + 's').length, 12);
    assert.deepEqual([result.window_p95_ms, result.window_p99_ms, result.window_mobile_p95_ms, result.window_mobile_p99_ms], [254, 745, 347, 915]);
    assert.equal(result.series[0].mobile_p95_ms, 250);
    assert.equal(result.window_web_p99_ms, 520);
  }
});

test('A missing client latency metric leaves the rest of System intact', async t => {
  const previousFetch = globalThis.fetch;
  const previousCredentials = process.env.GOOGLE_MONITORING_CREDENTIALS;
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type:'pkcs8', format:'pem' });
  process.env.GOOGLE_MONITORING_CREDENTIALS = JSON.stringify({ client_email:'reader@example.test',private_key:key });
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'isolated-test-token-2'});
    if (url.searchParams.get('filter')!.includes('kallo_client_latency')) return new Response('not found', {status:404});
    return Response.json({timeSeries:[{metric:{labels:{}},points:[{interval:{endTime:'2026-10-05T12:00:00Z'},value:{doubleValue:100}}]}]});
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousCredentials === undefined) delete (process.env as Record<string,string | undefined>).GOOGLE_MONITORING_CREDENTIALS;
    else process.env.GOOGLE_MONITORING_CREDENTIALS = previousCredentials;
  });
  const result = await getDirectMonitoring('2026-10-05','2026-10-05',true);
  assert.equal(result.series[0].p95_ms,100);
  assert.equal(result.series[0].mobile_p95_ms,undefined);
  assert.equal(result.window_mobile_p95_ms, null);
  assert.equal(result.window_web_p95_ms, null);
  assert.equal(result.window_mobile_p99_ms, null);
  assert.equal(result.window_p95_ms, 100);
});
