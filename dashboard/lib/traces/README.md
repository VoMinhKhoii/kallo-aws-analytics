# Dashboard backend contracts

## Traces

All three trace endpoints require a founder session. Types are client-safe in
`types.ts`; source adapters and queries are server-only dependencies.

- `GET /api/traces?w=24h|7d|30d&q=&status=all|pending|success|error&model=&flags=&cursor=&limit=25`
  returns `TraceList`: `{rows: TraceSummary[], next: string|null, items, nextCursor, retentionDays: 7}`.
  `items`/`nextCursor` are compatibility aliases of `rows`/`next`.
  Instead of `w`, `from=YYYY-MM-DD&to=YYYY-MM-DD` accepts inclusive UTC dates.
  Without dates/window the default is today UTC. `w` takes precedence and uses a
  rolling window; its initial end timestamp is signed into subsequent cursors.
  Limit is 1–50; dates span at most 366 days; literal case-insensitive search is
  limited to 160 characters. `model` matches `pipeline_runs.model_call2` exactly.
  `flags` is a comma-separated AND of `v3,chunked,rescue,fallback,retried,unmatched`.
  SQL applies every filter before the limit and orders by `(created_at,id)`
  descending. HMAC cursors bind all filters and full microsecond positions.
  Replays are excluded; their detail remains accessible by ID. The list is
  limited by the seven-day retention of `pipeline_requests`, even with `w=30d`.
- The v3 filter and labels use the recorded `single` pipeline version and fall back
  to the `opus` profile only when the version is absent. V3 estimates dishes and
  parts, retrieves candidates, checks their identities and assembles the meal.
  Accepted counts are parts with at least one accepted candidate. A chosen row
  requires the final ingredient's food ID in that part's candidate pool.
- Each row adds `modelCall1`, `modelCall2` (`string|null`), `items`, `kcalMid`
  (`number|null`), `error` (`string|null`), `ingredients`, `unmatched`, `attempts`,
  `chunkCount`, `rescueCount`, `fallbacks`, `retries` (`number`). Other existing
  `TraceSummary` fields remain. Models/counts come from the latest run by request
  ID, with count fallbacks from stage summaries. Nutrition prefers persisted
  summary values, then assembly bounded midpoint/displayed nutrition.
  `attempts` counts billed rows (`request_count=0`); reservations are excluded.
  `costUsd` is null if any attempt is unpriced, or if no attempts were recorded.
  Chunk/rescue counts prefer recorded stage counts; otherwise explicit attempt
  roles provide counts. Missing historical evidence produces zero counts.
  Retry flags count errored attempts with a later attempt of the same model or
  a fallback from that model, and the same explicit role when present. Without
  roles this is a heuristic: independent parallel work can look like retries.
- `GET /api/traces/:uuid` returns `TraceGraphDetail`, the existing `TraceDetail`
  envelope (`id,source,createdAt,status,errorCode,error,durationMs,rawInput,mealName,
  profile,summary,stages,calls,gaps,completeness`). Stage `input`/`output` are
  replaced by `inputBytes`/`outputBytes`; call `prompt`/`response` are replaced
  by `hasPrompt`/`hasResponse`. Other metadata remains. A synthetic 30-attempt
  graph is tested below 40 KiB; exceptionally large attempt counts, summary
  item lists or error messages may exceed that target. Postgres graph loads
  omit call text and non-assembly stage JSON at the SQL boundary.
- `GET /api/traces/:uuid/payload?node=<stageKey|callId>&source=<d1|logging|postgres>&kind=<stage|call>` returns `TracePayload`:
  `{input,output}` for a stage or `{prompt:string|null,response:string|null,
  promptIsTemplate?:true}` for a call. Exact returned stage keys/call IDs select
  the node; stage keys win a collision. Budget-only calls return null text.
  Missing rendered prompts fall back to `prompt_versions.template_sample`,
  explicitly marked as a template, never an exact provider request. Postgres
  fetches only that node's payload without the graph loader's cumulative cap.

`TraceCall.role` is `call1 | selector | call2_chunk | rescue_call1 |
rescue_selector | rescue_call2 | unknown`. Both sources share one classifier:
known explicit roles, decomposition → call1, and nutrition/matching response
JSON top keys `ranking` → selector, `mealItems` → call2_chunk. JSON shape
outranks token heuristics. Legacy selectors use <=64 output and <4000 input
tokens within matching/nutrition. Postgres can recover stale role metadata
from that shape when no response JSON evidence is available. Historical billed
attempt completion timestamps are compared with each stage's
`[created_at-duration_ms,created_at]` window.
Overlapping windows use the first stage in recorded order. Attempts completed
after `request.created_at+duration_ms` have `afterResponse:true`; unmatched
attempts retain unknown roles. Timing cannot reliably identify historical
parallel rescues. New explicit roles remove that ambiguity. Logged calls and
budget attempts are matched once by model, tokens and a five-second time
proximity; unmatched budget rows remain `budget:<uuid>` calls.

Detail verifies the Postgres request exists and reads Cloudflare D1 first.
For missing or incomplete captures it also checks Cloud Logging with a
five-second deadline and a 20-page / 3 MB budget. A complete copy wins.
Among partial copies the dashboard prefers more stages, then more recorded
calls. D1 wins a tie with Logging. Legacy Postgres rows can still supply
a richer trace. Billing rows alone cannot replace recorded stages.

When Postgres has only billing rows, the dashboard pairs recorded calls
once each by model, input and output tokens, and latency. It adds the
remaining billed attempts only if every recorded call matches and the
number of billing rows agrees with the request count. Partial graphs stay
uncached so a refresh can pick up late events. Payload reads use the graph's
source and event ID. Budget-only nodes check request ownership in Postgres.
Expired summaries return 404.
Legacy full loads retain 64 stages, 128 logged calls and 256 budget attempts,
with separate cumulative 768 KiB payload caps. Byte sizes/presence survive
omission; node payload retrieval is independent of those cumulative caps.
SQL has an eight-second statement timeout. Column discovery caches for 15 min.

Trace list success: `Cache-Control: private, max-age=30`, 30 s isolate cache.
Terminal detail/payload (`success,error,completed,failed`): `private, max-age=3600`.
Pending/unknown status and `refresh=1`: `no-store`. Errors are always no-store:
400 invalid filters/IDs/nodes/cursors, 404 missing request/node, 502 source
failure, 401 missing session, 403 reviewer, 503 auth not configured.

## Overview

`GET /api/admin/overview?w=24h|7d|30d` (legacy `days=7|30`, default 30d)
requires any dashboard session. It returns `Overview` from `../admin/overview.ts`
plus `collectedAt`:

- `days` (1 for 24h), `through` (today's UTC date).
- `kpis`: `meals,errorRate,p95MealLatencyMs,dau,newSignups,openFeedback`, each an
  `OverviewKpi {value:number|null,comparisonValue:number|null,previousValue:number|null}`.
  `value` includes today for window KPIs; DAU uses yesterday, the latest complete
  UTC day. Change pills must compare `comparisonValue` (N complete days ending
  yesterday) against `previousValue` (the preceding N complete days), never
  `value` against the prior window. For 24h, values cover [now−24h, now),
  comparisons use that interval and [now−48h, now−24h); meal series have exactly
  24 one-hour buckets anchored at the interval start. DAU/WAU keep their UTC
  daily definition; DAU has no rolling comparison badge. DAU comparisons use the final day of each
  complete window. Prior values require >=ceil(0.8*N) observed reservation days
  in both windows (run days for p95). Zero-traffic days conservatively do not
  establish telemetry coverage. Missing coverage suppresses the prior value.
- `mealsDaily:[{date,analysed,errors:number|null}]`, one point per selected day,
  including today; unavailable historical error counts are null.
- `activeUsersDaily:[{date,dau,wau}]` with distinct nonempty `user_hash` from
  `analytics.v_meals`; WAU covers that UTC day and its preceding six days.
- `needsAttention:{failedMealsToday,feedbackOpenOver48h,grantsEndingWithin3Days}`.
  Grants count accounts on active production promo Premium whose last grant
  ends within three days, excluding paying accounts, matching Premium's query.
- `coverage:{currentMealDays,previousMealDays,requiredDays,errorRetentionDays:7,
  p95Source,openFeedbackHistory:false}`.

Meals count primary `/api/analyze-meal` reservation events (`request_count=1`),
which the application writes once per analysis. These include failed attempts
that never emit a pipeline run, unlike `pipeline_runs`; they are the most
complete retained analysis-count source. Both budget events and runs have no
TTL reaper in the checked application schema, covering the 61-day query
horizon needed for 30-day comparisons. Writes are best effort, so coverage
is observed telemetry, not a completeness guarantee. Known replay requests
are excluded from reservations while their debug summary exists.
`pipeline_runs` has `total_ms` but no status; p95 is recorded pipeline duration,
not end-to-end HTTP latency, and may omit runs that fail before persistence.
Errors use the seven-day request store: rate = errors/reserved meals for the
7-day history even when 30d is selected (labeled as such). The 24h rate and
its preceding-24h comparison use errors/reservations in those exact intervals.
Longer-window error-rate comparisons are null.
Open feedback is a current snapshot; prior counts cannot be reconstructed
without status history and are null. Signups count retained `auth.users` rows;
deleted accounts are absent. Long-term replay identity cannot be recovered
from budget events after debug summaries expire.

## Metrics and cache

`GET /api/metrics?metrics=<comma-separated allowlist>&from=&to=&refresh=1`
keeps its existing bundle contract and per-metric partial errors. Loads run in
`Promise.all` batches of at most four, with a 60 s isolate cache keyed by metric,
source, role and exact bounds. ISO timestamp bounds request hourly live
Postgres facts (up to 48h, including comparison history); daily snapshots are
never substituted for rolling facts. Date ranges are limited to 61 days for
30d comparison history. `w=90d` and 90-day date ranges are rejected. Overview also caches 60 s, scoped by database, role,
days and UTC date. Both return `private, max-age=30, stale-while-revalidate=300`;
refresh returns no-store. Refresh bypasses a completed cache entry immediately;
concurrent identical in-flight loads still coalesce. Failed loads do not cache.
Caches are bounded and isolate-local; no shared cache or invalidation is implied.

## Local login

`DASHBOARD_EXTRA_ORIGINS` is a non-secret comma-separated exact origin allowlist
(e.g. `http://127.0.0.1:43123`); only HTTP(S) origins without path/query/credentials
are accepted. Default deployed origins remain trusted; non-production also
trusts the request's loopback origin. Forwarded headers never establish trust.
`DASHBOARD_COOKIE_SECURE=false` disables Secure only when the actual request URL
host is `localhost` or `127.0.0.1`, including production `next start`. All other
hosts retain Secure. Login and logout both evaluate cookie flags per request.
Credentials/session HMAC/eight-hour expiry, strict SameSite and HttpOnly remain.
Login keeps its 8 KiB body bound and optional Cloudflare per-IP/global limits.

Google Logging uses `GOOGLE_MONITORING_CREDENTIALS` with logging.read scope,
`GCP_PROJECT_ID` and optional `GCP_CLOUD_RUN_SERVICE`/`GCP_CLOUD_RUN_LOCATION`.
Production query plans, row volumes, capture coverage and IAM need deployment
verification; all backend tests use synthetic fixtures and fake transports.

## Dashboard windows

All page controls offer 24h, 7d and 30d. Overview, AI and Ingredients default to
30d; System defaults to 7d. Old `?w=90d` page links use those defaults. Traces
keeps its existing window control.

24h means rolling [now−24h, now), with 24 one-hour chart buckets where exact
facts exist. AI badges compare the preceding 24h. System requests that exact
interval from Cloud Monitoring with hourly chart alignment. Its 24h p95/p99
KPIs use separate whole-window distribution queries; hourly quantiles are
never averaged into a window quantile.
Ingredients filters decisions by `occurred_at`, added by Kallo migration
`20261016035816_ingredient_decisions_30d_with_time.sql` (Kallo PR #463; the copy in
this repo's `supabase/migrations/` only feeds the PGlite tests). Deploy Kallo first;
until it is live those metrics report a source error. Daily top-50 sampling still
applies to decision KPIs. Catalog checks and open feedback remain snapshots.

Logging adapters preserve each entry timestamp through multipart reassembly.
Call start = emit timestamp minus latency; missing timestamps omit the offset.
The shared classifier uses decomposition → Call 1, nutrition response top key
`ranking` → selector, `mealItems` → Call 2, then legacy token shape. Later
Call 1 calls are re-asks; Call 2 indexes are ordered per trace. Response lazily
loads Assembly's `result` plus request status/error/duration, while Assembly
retains its own output.
