---
title: Public API Idempotency-Key conflict detection needs both key-only commandId and api.idempotency_keys
author: Maxime
date: 2026-12-06
branch: fix/public-api-idempotency-key-conflict
id: l-b1623f36
scope: repo
status: active
src: agent
touches:
  - packages/peal-server/src/DrizzleStores.ts
  - packages/peal-server/src/Migrations.generated.ts
  - packages/peal-server/src/PealLive.ts
  - packages/peal-server/src/Public/Domain.ts
  - packages/peal-server/src/Public/PostsGroupLive.ts
  - packages/peal-server/src/Public/RateLimit.ts
  - packages/peal-server/src/Public/WebhooksGroupLive.ts
  - packages/peal-server/src/Public/schema.ts
---

## Decided
- Derive `commandId` in `packages/peal-server/src/Public/Domain.ts` (`idempotency`) from `(workspaceId, operation, within?, key)` without hashing `canonical(request)`, so `Domain.Aggregate` commands hit the same `commandId` and trigger `@alchemy.run/domain`'s `CommandIdReused` fingerprint check.
- Pair it with an atomic `IdempotencyKeys` payload-hash guard (`api.idempotency_keys`, enforced in `RateLimitLive` via `withIdempotencyGuard`) covering every mutating `/api/v1/*` route so `Domain.Decision` mutations (whose `TwoPhase.ts` replays `decided:<commandId>` without checking payload fingerprints), mixed handlers, and store-backed mutations also reject payload mismatches with `409 IdempotencyKeyReused`.

## Tried and ruled out
- Removing `canonical(request)` from `commandId` alone without a payload-hash guard: breaks `409 IdempotencyKeyReused` on `Domain.Decision` endpoints (`CreatePost`, `CreateUpload`, `RequestBoost`, `TagPost`, `SchedulePost`, `RevisePost`, `UpdateEndpoint`, `SendTest`, etc.) because `TwoPhase.ts` returns the first `decided:` receipt without verifying the payload.
- Including `POST /api/v1/posts/bulk-import` or `dryRun: true` previews in the HTTP guard: `dryRun: true` is read-only and legitimately precedes a live request under the same key, and `Import.aggregate.ts` owns its own `409 ImportKeyReused` contract with `importId`.

## In the code
- `packages/peal-server/src/Public/Domain.ts` (`idempotency`, `canonical`)
- `packages/peal-server/src/Public/Idempotency.ts` (`IdempotencyKeys`, `MemoryIdempotencyKeys`, `withIdempotencyGuard`)
- `packages/peal-server/src/Public/DrizzleIdempotencyKeys.ts` (`DrizzleIdempotencyKeys`)
- `packages/peal-server/src/Public/RateLimit.ts` (`RateLimitLive`)
- `packages/peal-server/src/Public/schema.ts` (`idempotencyKeys`)
