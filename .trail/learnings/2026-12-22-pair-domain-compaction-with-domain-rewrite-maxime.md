---
title: Pair Domain.Compaction with Domain.Rewrite delete to purge view input logs on Postgres
author: Maxime
date: 2026-12-22
branch: fix/analytics-expire-domain-organic-metrics
id: l-c798929a
scope: repo
status: active
src: agent
touches:
  - packages/domain/src/Peal.model.ts
  - packages/domain/src/analytics/Analytics.model.ts
  - packages/domain/test/AdsAndAnalytics.story.test.ts
  - packages/e2e/test/postgres-persistence.test.ts
  - packages/sdk/fern/openapi/openapi.json
  - packages/server/src/db/OperationalStoreMemory.ts
  - packages/server/src/db/OperationalStorePostgres.ts
  - packages/server/src/db/OperationalStoreTypes.ts
  - packages/server/src/index.ts
  - packages/server/src/runtime/PostgresClusterRuntime.ts
---

## Decided
- To genuinely expire organic post metrics held in `@alchemy.run/domain` on `PostgresClusterRuntime`, run `ForgetOrganicPostMetrics` followed by `CompactPostMetricSnapshot` (`Domain.Compaction`) and `PurgePostMetricSnapshot` (`Domain.Rewrite` with `delete: true`).
- Never delete `alchemy_domain_objects` rows for individual aggregates with direct SQL: a recreated aggregate restarts at sequence 1 and `WorkspaceAnalytics`'s persisted checkpoint treats new events as already seen.
- Discover candidate retention workspaces from both `OperationalStore.listDistinctWorkspaces` (`peal_memberships`, `peal_oauth_tokens`, `peal_workspace_billing`) and `listPostgresWorkspaceAnalyticsIds` (`alchemy_domain_objects`), because disconnecting a workspace's last social account leaves zero rows in `peal_oauth_tokens`.

## Tried and ruled out
- `ForgetOrganicPostMetrics` + `Domain.Compaction` alone: drops `event:*` rows on `Peal.PostMetricSnapshotAggregate/<key>` and clears `WorkspaceAnalytics.organicPosts`, but leaves every historical `OrganicPostMetricsRecorded` payload inside `Peal.WorkspaceAnalyticsViewV2/<wsId>`'s `in:*` and `entry:*` rows in `alchemy_domain_objects`. Pairing with `Domain.Rewrite(..., { delete: true })` recalls the view via `reached`, removes those `in:*`/`entry:*` rows, and preserves `meta.version` + view `checkpoints` so subsequent re-recording advances cleanly without sequence-1 collisions.
- Blocking on `PostMetricSnapshot.rewritten(receipt)` inside `runScheduledJobRetentionOnce`: hangs manual-drain in-memory harnesses (`makePealRuntimeInMemory({ manual: true })`, `MetricsSyncWorker.tear.ts`); staging the recall revision asynchronously through the durable outbox works on both live Postgres and manual-drain tests.

## In the code:
- `packages/domain/src/analytics/Analytics.model.ts` (`ForgetOrganicPostMetrics`, `OrganicPostMetricsForgotten`, `CompactPostMetricSnapshot`, `PurgePostMetricSnapshot`, `WorkspaceAnalytics`)
- `packages/server/src/workers/DomainAnalyticsRetention.ts` (`forgetAndPurgeOrganicPostMetric`, `pruneDomainOrganicMetricsOnce`, `cleanupStaleXDomainMetrics`)
- `packages/server/src/runtime/PostgresClusterRuntime.ts` (`listPostgresWorkspaceAnalyticsIds`)
- `packages/e2e/test/postgres-persistence.test.ts` (live PostgreSQL 18 compaction, rewrite recall, and re-record verification)
