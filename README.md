# Kallo Analytics Plane on AWS — RMIT Cloud Computing Assessment 3

## Overview

Kallo Analytics Plane is a low-cost analytics and operations layer for `kallo.fit`. It extracts privacy-reduced views from Supabase, lands raw data in Amazon S3, transforms it with AWS Glue, loads dashboard aggregates into DynamoDB, and serves them through API Gateway to a Next.js dashboard. Google Cloud Monitoring supplies Cloud Run runtime metrics, while a scheduled collector converts Cloud Run request logs into privacy-bounded hourly AI/non-AI latency histograms in DynamoDB. Exact AI-meal traces use one bounded server-side Supabase RPC and never enter the Glue aggregate path.

The architecture is deliberately shaped by AWS Academy Learner Lab constraints: a USD 50 total budget, `us-east-1` only, the pre-existing `LabRole`, restricted service availability, and tight Glue and Lambda limits. The persistent data stack therefore favors scheduled batch processing and pay-per-request storage, while the costlier ALB and ECS presentation stack is disposable and should run only for development or demonstrations.

## Meal reader settings

Founders can open **Rollouts → Meal pipeline v3 → Edit rollout** to choose Claude Opus, Sonnet or Haiku 5.5, low or medium effort, and prompt caching off, for five minutes or for one hour. The saved settings appear above the performance comparison. Expand **User overrides** to edit individual accounts. Changes require a reason and can be undone in Activity. The defaults are Opus, low and one hour. The full prompt, named fields and Haiku identity matching stay fixed. V3 comparison metrics include all reader selections in the chosen window.

Apply Kallo’s `20261216181158_meal_reader_config.sql` migration and deploy its reader support before changing settings. The controls appear when `feature_flags.reader_config` exists. The app refreshes the flag within 30 seconds. The existing rollout and emergency switch still govern who gets v3.

## Architecture

```mermaid
flowchart LR
  EB[EventBridge] --> EX[Extract Lambda]
  SB[(Supabase)] --> EX
  EX --> S3R[(S3 raw)] --> GL[Glue] --> S3C[(S3 curated)]
  GL --> LD[Loader Lambda] --> DB[(DynamoDB)]
  GCM[Google Cloud Monitoring] --> CM[Observability collector Lambda] --> DB
  LOG[Cloud Logging request logs] --> CM
  EBR[EventBridge every 5 min] --> CM
  UI[Next.js on Vercel or ECS / ALB] --> API[API Gateway + Lambdas]
  API --> DB
  UI -. exact-trace RPC .-> SB
```

## Directory map

```text
infra/       CloudFormation stacks and deployment guidance
lambdas/     Extraction, loading, API, and authorizer functions
glue/        PySpark ETL job and pure transformation logic
dashboard/   Next.js analytics dashboard and local mock data
scripts/     Learner Lab deployment and teardown helpers
supabase/    Assessment mirror of Kallo's canonical analytics SQL migrations
docs/        Architecture report and submission documentation
tests/       Repository-level pytest checks
```

## Quickstart

The production admin dashboard is hosted at [admin.kallo.fit](https://admin.kallo.fit)
on Cloudflare Workers. It includes Kallo's Premium admin console, live account and
pipeline overview, feedback triage, and direct production analytics. See
[Cloudflare deployment](docs/cloudflare-admin.md) for setup, sources, and deployment.

Run the Python tests:

```sh
pytest
```

Run the dashboard locally with mock data:

```sh
cd dashboard
npm install
MOCK_API=1 npm run dev
```

For AWS deployment, follow [scripts/README.md](scripts/README.md) and [infra/README.md](infra/README.md).

The historical Vercel deployment is the assessment submission URL. Cloudflare is
the permanent production admin host. ALB + ECS Fargate remains the assessment
presentation path and runs only for assessment sessions because of its hourly cost.

[docs/solution-architecture.md](docs/solution-architecture.md) is the graded report.
