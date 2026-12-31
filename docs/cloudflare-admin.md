# Kallo admin on Cloudflare

Production: https://admin.kallo.fit

Fallback host: https://kallo-admin.minhkhoitdn.workers.dev

The permanent operator console runs as the `kallo-admin` Cloudflare Worker,
using Next.js 15 and OpenNext. Static assets use Workers Assets. Authentication
uses the existing founder/reviewer credentials and signed eight-hour cookies.
Credentials are Worker secrets and never included in the browser bundle.

## Features and sources

- `/`: production account counts, request trends, and open feedback.
- `/premium`: welcome-offer settings, account search/details, selected/group/everyone
  grants, end free access, preview counts, and audited undo.
- `/email`: campaign email. Write the body in HTML with a live preview, keep an
  English and a Vietnamese version, pick an audience, send a test, then send. See
  [Email campaigns](#email-campaigns).
- `/requests`: paginated original requests, stage timings, and model-call metadata.
- `/feedback`: paginated feedback and status triage.
- `/analytics`, `/ingredients`: the existing analytics contract, aggregated
  directly in Postgres from privacy-reduced `analytics.v_*` views. No Academy lab
  session is required. Token estimates use the documented 9 September 2026 pricing
  snapshot from `glue/transforms.py`; unknown models remain unpriced.
- `/ai`: AI spend, calls, tokens, cost per 1k meals, p95/p99 latency, error,
  fallback and cache-hit rates per model over 7, 30 or 90 UTC days, each KPI
  compared with the window before it (only when the data covers at least 80% of
  that earlier window). It reads four metrics (`ai_usage_daily`,
  `ai_model_window`, `ai_meals_daily`, `ai_meal_window`) from
  `analytics.v_budget_events`. Cost is the `cost_usd` Kallo records on every model
  call, priced from the provider's token counts; models Kallo cannot price stay
  unpriced and are counted. Percentiles are computed over raw calls per window,
  never averaged from daily values.
- `/ai?tab=safety`: how Kallo's check on typed meals performs (Kallo ADR 0043): refusals
  by reason, p50, p95 and p99 latency, how often the backup model answered, cost, the refused texts and the
  let-in meals that scored closest to a refusal. Founder only, because it shows what people
  typed. It reads the `input_screen` calls and the final event of each request from the
  `TRACES` D1 database (`lib/safety-check/report.ts`), so it needs that binding.
- `/system`: Google Monitoring queried directly using the existing read-only reader.
  Direct mode shows HTTP percentiles across all traffic. The optional AWS collector's
  AI/non-AI HTTP split is available only in AWS mode; direct mode does not invent it.
- `/trace`: bounded server-side Supabase RPCs with the existing sanitization boundary.

Premium domain logic was ported from Kallo PR #415, commit
`d1a73a950bbb62c2d8596022e2b7b3c3cf3200cd`. Modules under
`dashboard/lib/admin/premium/` preserve its transactions, paying-account exclusion,
production/sandbox grants, audit attribution, and one-time undo. The database must
have Kallo's Premium migrations from PRs #414–415. Kallo's own deployment applies
these migrations; this repository does not push them.

Kallo also owns `analytics.v_budget_events`. The `/ai` page needs its
`cost_usd`, `latency_ms`, `fallback_from` and `cache_write_tokens` columns from
Kallo PR #460; deploy the dashboard only after those migrations are on production.

Account-level records and Premium reads/writes require founder access. Mutations
require same-origin requests. Reviewers can read aggregate analytics, monitoring,
and the existing bounded trace contract.

## Deploy

Every database query on the Worker goes through the `HYPERDRIVE` binding
(`lib/admin/db/client.ts`). The `kallo-admin-db` configuration points to the
production Supabase session pooler on port 5432 and holds its own copy of the
database password, so update it whenever that password changes. Keep query
caching disabled so admins see changes immediately on refresh, and keep the
origin connection limit at 5: the pooler has 15 slots and Kallo needs the rest.

- `withAdminRead` is for reads: one read-only transaction with an eight-second
  statement timeout.
- `withAdminDb` is for writes, and for trace pages that wait on D1 or Cloud
  Logging between queries. Hyperdrive takes the connection back after each query.

Never run a plain `SET` through the production pooler. It stays on a connection
Kallo shares; use `SET LOCAL` inside a transaction. `DATABASE_URL` is only used
outside Workers (`next dev`, scripts and tests).

The public `/api/health` endpoint only checks that the Worker responds.
To check database access, verify that `/api/admin/status` returns
`{"ok":true}` in a signed-in session and refresh both Overview and Premium.
The deployment verifier runs these three requests concurrently for each
Overview window.

From `dashboard/`:

```sh
npm ci
npx wrangler whoami
npm run typecheck
npm run test:db
npm run test:admin
npm run test:metrics
npm run test:ai-usage
npm run test:email
npx wrangler d1 migrations apply kallo-admin-email --remote
npm run deploy
```

`npm run deploy` builds Next.js, generates OpenNext, and deploys the Worker.
`npm run preview` builds and serves the Worker locally. `npm run cf-typegen`
regenerates binding declarations without conflicting Workers DOM types.

The compatibility date uses Cloudflare's UTC date, which can be a day behind the
local timezone. `wrangler.jsonc` contains a Custom Domain and an exact
`admin.kallo.fit/*` route. The exact route overrides Kallo's wildcard proxy.
Keep both entries. The root app's routes are unaffected. Version preview URLs
are disabled; workers.dev enforces the same login.

## AI trace store (D1)

Kallo's AI meal traces live in the `kallo-traces` D1 database (APAC), bound to
this Worker as `TRACES` in `wrangler.jsonc`. The `kallo-trace-ingest` Worker
(`../trace-ingest/README.md`) fills it. Trace detail reads D1 first, then Cloud
Logging, then the old Postgres tables. The Ingredients metrics (`ingredient_*`,
`corpus_reverse_lookup`) read D1's `ingredient_decisions`
(`lib/admin/decision-metrics.ts`) and fall back to the Postgres view only when
the binding is missing. `next dev` gets local bindings from
`initOpenNextCloudflareForDev` in `next.config.ts`.

Deploy order at cutover: the ingest Worker and its secret, then the backfill
from Cloud Logging, then Kallo with `TRACE_INGEST_URL` / `TRACE_INGEST_SECRET`,
then this dashboard.

## Email campaigns

`/email` is founder-only. A campaign is an HTML body per language, an audience and
a sender.

- **Content.** The founder writes only the inside of the card. `lib/email/render.ts`
  wraps it in Kallo's email layout (logo, espresso card, footer copied from Kallo's
  `lib/infra/email/templates/layout.ts`), fills `{{name}}`, `{{name|fallback}}`,
  `{{email}}` and `{{unsubscribe_url}}`, and builds the plain-text part. The
  preview, test sends and real sends all use this one renderer.
- **Languages.** Each recipient gets the version for their app language
  (`user_profiles.preferred_locale`). An empty Vietnamese version falls back to
  English. "Translate from English" drafts it with Workers AI (the `AI` binding);
  nothing is sent until the founder sends it.
- **Audience.** Read from Postgres at send time (`lib/email/audience.ts`): everyone,
  a group (plan, meal activity, app language, signup dates) or picked accounts.
  Only confirmed, live, non-anonymous addresses. Paying accounts can be emailed.
- **Store.** The `kallo-admin-email` D1 database (`EMAIL_DB`, schema in
  `dashboard/migrations/`) holds drafts, a row per recipient once a campaign
  starts, and the suppression list. Kallo's Postgres is only read.
- **Sending.** Starting a campaign freezes it and queues its recipients. The open
  page then sends one batch per request (50 with Resend, 20 with Cloudflare).
  Closing the tab pauses the send; opening the campaign resumes it. A recipient is
  sent at most once: only throttled (429) sends are retried, and a batch left
  unanswered for 10 minutes is marked failed instead of resent.
- **Unsubscribe.** Every email has a footer link and `List-Unsubscribe` /
  `List-Unsubscribe-Post` headers pointing at the public
  `/api/email/unsubscribe` route, signed with `EMAIL_LINK_SECRET`. Unsubscribes
  and permanent bounces join the suppression list, which every later send skips.
- **Senders.** Amazon SES (`SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY`) and Resend
  (`RESEND_API_KEY`) are meant for campaigns; the page picks SES when it is set up.
  Resend's free plan stops at 100 emails a day. All senders use Kallo's address,
  `Kallo <notifications@mail.kallo.fit>`, by default (`SES_FROM` / `RESEND_FROM` /
  `CLOUDFLARE_EMAIL_FROM` override it). SES reports a bounce after it accepted the
  email, so it shows as sent here and does not join our suppression list; SES keeps
  its own list and stops mailing that address. Cloudflare Email Sending
  (`CLOUDFLARE_EMAIL_API_TOKEN`) works too, but Cloudflare allows transactional
  mail only, and Kallo's sign-in emails share that sender. The page warns before a
  campaign goes out through it.

`mail.kallo.fit` is already verified in Kallo's Resend and Amazon SES accounts. The
Worker's `RESEND_API_KEY`, `CLOUDFLARE_EMAIL_API_TOKEN` and the two SES keys are
copies of Kallo's `kallo-prod-resend-api-key`, `kallo-prod-cloudflare-email-api-token`,
`kallo-prod-ses-access-key-id` and `kallo-prod-ses-secret-access-key` in Google
Secret Manager. `EMAIL_LINK_SECRET` exists only in the Worker; changing it breaks
the unsubscribe links in every email already sent.

## Secrets

Set these through Cloudflare secrets using interactive stdin or an ignored,
protected file. Never put values into command arguments or commits.

- `DASHBOARD_FOUNDER_USERNAME`, `DASHBOARD_FOUNDER_PASSWORD`
- `DASHBOARD_REVIEWER_USERNAME`, `DASHBOARD_REVIEWER_PASSWORD`
- `DASHBOARD_SESSION_SECRET`
- `ADMIN_EMAILS` or `DASHBOARD_ADMIN_EMAIL` (real audit identity)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY`
- `GOOGLE_MONITORING_CREDENTIALS` (existing read-only service-account JSON)
- `GCP_PROJECT_ID`, `GCP_CLOUD_RUN_SERVICE`, `GCP_CLOUD_RUN_LOCATION`
- `EMAIL_LINK_SECRET` (32+ random characters; signs unsubscribe links, so never
  rotate it once campaigns are out)
- `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` (an IAM user that can only send
  from `@mail.kallo.fit`), `RESEND_API_KEY` and, optionally,
  `CLOUDFLARE_EMAIL_API_TOKEN` (Email Sending: Edit). Optional overrides:
  `SES_REGION` (default `ap-southeast-1`), `SES_FROM`, `RESEND_FROM`,
  `CLOUDFLARE_EMAIL_FROM`, `EMAIL_REPLY_TO`

`METRICS_SOURCE=postgres` is a nonsecret Wrangler variable. Optional AWS mode needs
`API_BASE_URL`, `DASHBOARD_TOKEN`, and an active AWS data stack. Local secrets belong
in ignored `.env.local` / `.dev.vars` files. Keep the JSON key outside the repository.
`scripts/verify-live.mts` reads all metric contracts and Monitoring without writes.
`node --import tsx scripts/verify-deployment.mts` verifies the deployed custom
domain, TLS, login roles, live APIs, and mutation protections without changing
business records. It uses public DNS to avoid a cached predeployment DNS failure.

## Validation

- Production build, packaging, and deployment.
- Founder login, overview, Premium, account search/details, request/feedback lists,
  request inspection, and grant previews.
- Anonymous/reviewer denial for founder APIs and cross-origin mutation denial.
- Eleven Premium safety and isolated PostgreSQL integration checks for grant,
  end, undo, targeting, paying-account protection, offer settings, and rollback.
- Three metric checks cover all thirteen SQL metrics with controlled data,
  distribution-preserving Monitoring aggregation, and coherent daily mappings.
- Live reads of thirteen analytics metrics and Google Monitoring.

Validation does not grant/end Premium, change signup settings, or triage real
feedback. Writes preserve the upstream transaction implementation.
Historical requests with no stored stage/model-call records show explicit empty
states; the dashboard does not synthesize missing telemetry. Ingredients rankings
retain bounded groups, and the UI labels those subsets and summed daily queries.

## Cloudflare agent setup

Official Cloudflare skills were installed under `~/.agents/skills/` and Codex's
global skills directory. Five MCP servers were registered in
`~/.codex/config.toml`: `cloudflare`, `cloudflare-docs`, `cloudflare-bindings`,
`cloudflare-builds`, and `cloudflare-observability`. Restart Codex to load them
in a new session. Four use OAuth; the documentation server is public. Wrangler
is already authenticated.

## System latency by client

The System page keeps the all-request Cloud Run p95. Two additional tabs use
the `kallo_client_latency` distribution, grouped by `client_family` before
calculating percentiles. Client identity is inferred from the user agent.

- **Mobile API** covers Flutter's `Dart/` requests to `/api/`, including the
  authentication proxy. Meal analysis, label scans and reminder ticks are excluded.
- **Website** covers `Mozilla/` requests outside the API, including pages and
  static assets. Browser API calls and unknown clients stay in the all-request
  metric only. Known automated traffic is excluded from both tabs.

The numbers measure Cloud Run request time. Cached responses served entirely
at the edge and time spent on the device are outside this measurement.
Each tooltip count comes from that client's histogram for the interval.
The header uses the available samples across the selected window.

For a new project, review the service filter and run from the repository root:

```sh
gcloud logging metrics create kallo_client_latency --project="$GCP_PROJECT_ID" \
  --config-from-file=infra/monitoring/kallo_client_latency.json
```

Production collection began on 2026-12-15 at 08:49 UTC. Earlier samples in
`kallo_app_latency` combine populations and cannot be backfilled into this split.
Reverting the dashboard leaves both metrics collecting independently.
