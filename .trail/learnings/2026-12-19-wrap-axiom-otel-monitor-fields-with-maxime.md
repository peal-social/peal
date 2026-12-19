---
title: Wrap Axiom OTel monitor fields with column_ifexists for empty datasets
author: Maxime
date: 2026-12-19
branch: fix/prod-metrics-and-monitors
id: l-bbabf9df
scope: repo
status: active
replaces: l-d6f1002c
src: agent
touches:
  - packages/server/src/http/PealHttpServer.ts
  - packages/stacks/src/telemetry.stack.ts
  - packages/stacks/test/stacks.test.ts
  - packages/stacks/src/app.stack.ts
  - packages/server/src/telemetry/Observability.ts
  - packages/server/src/config/ServerConfig.ts
---

## Decided
- Wrap Axiom OTel monitor field references in `packages/stacks/src/telemetry.stack.ts` with `column_ifexists`:
  - `tostring(column_ifexists("status.code", "")) == "ERROR"` (handles `otel:traces:v1` uppercase `"ERROR"` status and fresh/zero-error datasets where `status.code` has not materialized yet).
  - `extend _custom = column_ifexists("attributes.custom", dynamic({}))` then `isnotnull(_custom['domain.{policy,saga,projection,view}'])` (Alchemy Domain emits those keys only on traces, never `domain.consumer`).
  - `column_ifexists("severity_number", 0) >= 17` (Effect OTLP logs use `severityNumber` 17/21 stored as `severity_number`; `severityText` fails).
- Keep `AppStack` reading `PealTelemetry` state references (`OtelIngestToken`, `TracesDataset`, `LogsDataset`, `MetricsDataset`) first, always emitting explicit per-stage `AXIOM_{TRACES,LOGS,METRICS}_DATASET` (because `PealServer` sets `NODE_ENV=production` in every stage) and rejecting `peal-prod-*` / `peal-production-*` case-insensitively outside `prod`.
- Derive HTTP error metrics status via `HttpServerError.causeResponse(cause)` inside `Effect.onError` in `packages/server/src/http/PealHttpServer.ts` instead of hardcoding `status: 500`, so `RouteNotFound` 404s record `status_code=404, status_class=4xx`.

## Tried and ruled out
- Direct `['status.code'] == "ERROR"`, `['attributes.custom']['domain.*']`, and `['severity_number'] >= 17`: valid on populated datasets (`peal-production-*`), but Axiom's monitor validator returns HTTP 400 `invalid field` on empty or zero-error datasets (`peal-staging-*`, `peal-prod-*`) where those columns have not materialized yet.
- Comparing `['status.code'] == 2` or referencing `['attributes.domain.*']` / `severityText`: always HTTP 400 against Axiom's OTel schema.
- Hardcoding `status: 500` in `Effect.onError` in `PealHttpServer.ts`: polluted `peal.http.{requests,errors}` with false 5xx counts on `GET /api/ready` and `/.well-known/glama.json` 404s.

## In the code:
- `packages/stacks/src/telemetry.stack.ts` (`serverErrorSpansAplQuery`, `domainHandlerErrorsAplQuery`, `errorLogsSpikeAplQuery`)
- `packages/stacks/src/app.stack.ts` (`resolveAxiomServerEnvironment`, `PROD_DATASET_PREFIX_PATTERN`)
- `packages/server/src/http/PealHttpServer.ts` (`Effect.onError`, `HttpServerError.causeResponse`)
- `packages/server/src/telemetry/Observability.ts` (`makeRedactingOtlpHttpClient`, `makeObservabilityLayer`)
- `packages/server/src/config/ServerConfig.ts`
