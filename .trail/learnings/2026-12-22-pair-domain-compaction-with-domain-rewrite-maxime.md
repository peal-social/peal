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
- To genuinely expire organic post metrics held in `@alchemy.run/domain` on `PostgresClusterRuntime`, run `PurgePostMetricSnapshot` (`Domain.Rewrite` with `delete: true`) FIRST (not after `ForgetOrganicPostMetrics`) so failed or interrupted purges leave the entry discoverable in `WorkspaceAnalytics` for retry on the next hourly sweep. Keep `WorkspaceAnalytics` at `version: 1` (adding new fields as `Schema.optionalKey`) so existing `Peal.WorkspaceAnalyticsViewV1/<ws>` objects are purged in place rather than orphaned behind a `V2` view.
- For active posts that remain within their retention window, trim aged historical `OrganicPostMetricsRecorded` events (>29d YouTube/X, >90d others) with `PruneExpiredOrganicPostMetrics` (`Domain.Rewrite` returning `null` for events older than `cutoff`), dropping aged `event:`, `in:`, and `entry:` rows while keeping newer events and current counts intact.
- Never delete `alchemy_domain_objects` rows for individual aggregates with direct SQL: a recreated aggregate restarts at sequence 1 and `WorkspaceAnalytics`'s persisted checkpoint treats new events as already seen.
- Discover candidate retention workspaces from both `OperationalStore.listDistinctWorkspaces` (`peal_workspace_memberships`, `peal_oauth_tokens`, `peal_workspace_billing`) and `listPostgresWorkspaceAnalyticsIds` (`alchemy_domain_objects`), because disconnecting a workspace's last social account leaves zero rows in `peal_oauth_tokens`.

## Tried and ruled out
- `ForgetOrganicPostMetrics` + `Domain.Compaction` alone: drops `event:*` rows on `Peal.PostMetricSnapshotAggregate/<key>` and clears `WorkspaceAnalytics.organicPosts`, but leaves every historical `OrganicPostMetricsRecorded` payload inside `Peal.WorkspaceAnalyticsViewV1/<wsId>`'s `in:*` and `entry:*` rows in `alchemy_domain_objects`. Furthermore, running `ForgetOrganicPostMetrics` before `PurgePostMetricSnapshot` removes the entry from `WorkspaceAnalytics` immediately so an interrupted purge would never be retried.
- Bumping `WorkspaceAnalytics` from `version: 1` to `version: 2`: moved the view to `Peal.WorkspaceAnalyticsViewV2/<ws>` and orphaned pre-existing `Peal.WorkspaceAnalyticsViewV1/<ws>` rows forever in existing Postgres databases.
- Blocking on `PostMetricSnapshot.rewritten(receipt)` inside `runScheduledJobRetentionOnce`: hangs manual-drain in-memory harnesses (`makePealRuntimeInMemory({ manual: true })`, `MetricsSyncWorker.tear.ts`); staging the rewrite revisions asynchronously through the durable outbox works on both live Postgres and manual-drain tests.

## In the code:
- `packages/domain/src/analytics/Analytics.model.ts` (`ForgetOrganicPostMetrics`, `OrganicPostMetricsForgotten`, `CompactPostMetricSnapshot`, `PurgePostMetricSnapshot`, `PruneExpiredOrganicPostMetrics`, `WorkspaceAnalytics`)
- `packages/server/src/workers/DomainAnalyticsRetention.ts` (`forgetAndPurgeOrganicPostMetric`, `pruneAgedActiveOrganicPostEvents`, `pruneDomainOrganicMetricsOnce`, `cleanupStaleXDomainMetrics`)
- `packages/server/src/db/OperationalStorePostgres.ts` (`listDistinctWorkspacesQuery` over `peal_workspace_memberships`, `peal_oauth_tokens`, `peal_workspace_billing`)
- `packages/server/src/runtime/PostgresClusterRuntime.ts` (`listPostgresWorkspaceAnalyticsIds`)
- `packages/e2e/test/postgres-persistence.test.ts` (live PostgreSQL 18 V1 purge, active-post aged-event trimming, interrupted purge retry, and `listDistinctWorkspaces` verification)
