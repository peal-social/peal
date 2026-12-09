---
title: "Cluster.Cron layers must be provided inside the run effect, not the Construction phase"
author: Maxime
date: 2026-12-09
branch: t3/investigate-production-api-failures
id: l-01ff57d1
scope: repo
status: active
src: agent
touches:
  - packages/peal-server/src/Docker/Answers.ts
  - packages/peal-server/src/Http.ts
  - packages/peal-server/src/Media/OrphanSweepCron.ts
  - packages/peal-server/test/HttpMetrics.test.ts
  - packages/peal-server/test/Media/OrphanSweep.test.ts
  - packages/peal-server/test/StaffHealth.test.ts
---

## Decided

- Build or borrow `SharedDrizzle`-backed layers inside a `Cluster.Cron`'s returned run effect (e.g. `OrphanSweepFromConfig.pipe(oncePerProcess, runOrphanSweep, Effect.succeed, Effect.provide(Pool))`) and provide `IndexDrizzle` to every Postgres-backed dependency (`DrizzleAssetIndex`, `s3Ownership`, `FolderRecordFromConfig`) so they share the runner's single bounded pool.
- In `packages/peal-server/src/Docker/Answers.ts`, classify failed/interrupted requests with `HttpServerError.causeResponse` inside `Effect.onExit` rather than hardcoding `500` in `Effect.tapCause`, and serve `/api/staff/*` via `StaffPublicAddress` in `packages/peal-server/src/StaffAddress.ts` and `packages/peal-server/src/Http.ts` because Cloudflare Tunnel forwards `/api/*` straight to `peal-api`.

## Tried and ruled out

- Providing `OrphanSweepFromConfig` in `MediaOrphanSweep.make`'s Construction phase (`Effect.provide(Layer.merge(OrphanSweepFromConfig, Pool))`): Effect closes that layer's scope as soon as Construction returns, so every hourly run at `:23` failed inside `Media.Ownership.hold` with `InterruptError: All fibers interrupted without error` when `sharedDrizzle` ran a Postgres query under the closed scope.
- Using `Effect.tapCause` in `Docker/Answers.ts` with hardcoded `status: 500`: turned both `RouteNotFound` (404) and `ClientAbort` (499) into `500` counts in `peal.http.requests` while omitting `"answered"` logs, tripping the API fast-burn monitor on low traffic.

## In the code

- `packages/peal-server/src/Media/OrphanSweepCron.ts`
- `packages/peal-server/src/Docker/Answers.ts`
- `packages/peal-server/src/StaffAddress.ts`
- `packages/peal-server/src/Http.ts`
