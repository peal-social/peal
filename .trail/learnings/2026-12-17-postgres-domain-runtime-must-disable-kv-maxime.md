---
title: Postgres domain runtime must disable KV retention and invalidate object cache on direct SQL deletes
author: Maxime
date: 2026-12-17
branch: t3/058e6155
id: l-e28ae2ea
scope: repo
status: active
src: agent
touches:
  - packages/app/src/App.ts
  - packages/app/src/api/DomainRpcClient.ts
  - packages/app/src/app/AppCommands.ts
  - packages/app/src/features/analytics/AnalyticsView.ts
  - packages/app/src/features/composer/ComposerView.ts
  - packages/app/src/features/publish/PublishView.ts
  - packages/app/src/features/settings/DeveloperSettingsViews.ts
  - packages/app/src/features/settings/WorkspaceSettingsViews.ts
  - packages/app/src/styles/app.css
  - packages/domain/src/Apis.api.ts
---

## Decided
- Pass `{ retention: false }` to `DomainDurableObjects.makePlatform(host, { retention: false })` in `PostgresClusterRuntime.ts` (matching Alchemy's `EffectCluster/index.ts`). On Postgres, KV retention (`aged:*` markers) is unnecessary and adds 6–12 extra SQL queries per domain write transaction.
- Keep `makeCachedObjectStorage` write-through cached on the single-node Postgres runtime and always call `invalidatePostgresObjectCacheForWorkspace(workspaceId)` right after direct SQL `DELETE FROM alchemy_domain_objects` (as in `ErasureWorker.ts`) so GDPR erasure never serves stale cached aggregate or view state.
- Use `SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { shardsPerGroup: 1 } })` with `SqlMessageStorage` so single-node deployments avoid 300-shard `pg_locks` startup checks and idle shard polling.
- In `TokenVault.ts`, when decoding base64 with `Buffer.from(encoded, "base64")`, enforce canonical round-trip equality (`buf.toString("base64") !== encoded`) because Bun/Node `Buffer.from` silently accepts non-canonical padding that `atob` and PBT tamper tests reject.

## Tried and ruled out
- Uncached per-key `ObjectHost.objectStorage` with per-write `pg_advisory_xact_lock` and KV retention enabled: produced 11.3x more SQL statements (32,369 vs 2,855 in benchmark suite) and 402x more explicit transactions (2,011 vs 5).
- Plain `Buffer.from(encoded, "base64")` without canonical re-encode check in `base64ToBytes`: broke tampered-ciphertext rejection in `packages/server/test/adapters-edge-cases.pbt.test.ts`.

## In the code:
- `packages/server/src/runtime/PostgresClusterRuntime.ts` (`makeCachedObjectStorage`, `invalidatePostgresObjectCacheForWorkspace`, `DomainDurableObjects.makePlatform`, `SingleRunner.layer`)
- `packages/server/src/workers/ErasureWorker.ts` (`invalidatePostgresObjectCacheForWorkspace`)
- `packages/server/src/auth/TokenVault.ts` (`base64ToBytes`)
