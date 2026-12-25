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
- For active posts that remain within their retention window, trim aged historical `OrganicPostMetricsRecorded` events (>29d YouTube/X, >90d others) with `PruneExpiredOrganicPostMetrics` (`Domain.Rewrite` returning `null` for events older than `cutoff`), keyed by platform and UTC cutoff hour (`prune_aged:<platform>:<YYYY-MM-DDTHH>`, without `syncedAtMs`) so static posts crossing the cutoff trim on the very next hourly sweep without inflating counts on subsequent hours, while `prunePostgresDomainRetentionOnce` sweeps completed `rw:` (with `"done":true` and no active `rw-job`) and settled `revised:` (with no matching `rev-wait:`) rows after 7 days (`DOMAIN_REWRITE_RETENTION_MS`) so rewrite receipts stay bounded.
- Never delete `alchemy_domain_objects` rows for individual aggregates with direct SQL: a recreated aggregate restarts at sequence 1 and `WorkspaceAnalytics`'s persisted checkpoint treats new events as already seen.
- Discover candidate retention workspaces on PostgreSQL strictly from persisted view snapshots and ad tokens (`listPostgresWorkspaceAnalyticsViewIds`, `listPostgresWorkspaceAdsViewIds`, and `listPostgresAdTokenWorkspaceIds`) rather than unioning `OperationalStore.listDistinctWorkspaces` (which would hydrate and cache empty `WorkspaceAds`/`WorkspaceAnalytics` views for every idle workspace and evict hot cached objects once workspaces exceed `MAX_CACHED_INSTANCES`); keep `OperationalStore.listDistinctWorkspaces` for in-memory deployments without `SqlClient`, and because persisted snapshots survive deleting a workspace's last token, disconnected accounts remain discoverable.

## Tried and ruled out
- `ForgetOrganicPostMetrics` + `Domain.Compaction` alone: drops `event:*` rows on `Peal.PostMetricSnapshotAggregate/<key>` and clears `WorkspaceAnalytics.organicPosts`, but leaves every historical `OrganicPostMetricsRecorded` payload inside `Peal.WorkspaceAnalyticsViewV1/<wsId>`'s `in:*` and `entry:*` rows in `alchemy_domain_objects`. Furthermore, running `ForgetOrganicPostMetrics` before `PurgePostMetricSnapshot` removes the entry from `WorkspaceAnalytics` immediately so an interrupted purge would never be retried.
- Keying `PruneExpiredOrganicPostMetrics` `rewriteId` by UTC day + `syncedAtMs`: caused up to a 23-hour delay when static posts crossed the 29-day cutoff later on the same UTC day (and inflated `domainOrganicEventsTrimmed` from cached receipts), while changing posts minted extra `rw:` rows never swept by `prunePostgresDomainRetentionOnce`.
- Bumping `WorkspaceAnalytics` from `version: 1` to `version: 2`: moved the view to `Peal.WorkspaceAnalyticsViewV2/<ws>` and orphaned pre-existing `Peal.WorkspaceAnalyticsViewV1/<ws>` rows forever in existing Postgres databases.
- Blocking on `PostMetricSnapshot.rewritten(receipt)` inside `runScheduledJobRetentionOnce`: hangs manual-drain in-memory harnesses (`makePealRuntimeInMemory({ manual: true })`, `MetricsSyncWorker.tear.ts`); staging the rewrite revisions asynchronously through the durable outbox works on both live Postgres and manual-drain tests.

## In the code:
- `packages/domain/src/analytics/Analytics.model.ts` (`ForgetOrganicPostMetrics`, `OrganicPostMetricsForgotten`, `CompactPostMetricSnapshot`, `PurgePostMetricSnapshot`, `PruneExpiredOrganicPostMetrics`, `WorkspaceAnalytics`)
- `packages/server/src/workers/DomainAnalyticsRetention.ts` (`forgetAndPurgeOrganicPostMetric`, `pruneAgedActiveOrganicPostEvents`, `pruneDomainOrganicMetricsOnce`, `cleanupStaleXDomainMetrics`)
- `packages/server/src/db/OperationalStorePostgres.ts` (`listDistinctWorkspacesQuery` over `peal_workspace_memberships`, `peal_oauth_tokens`, `peal_workspace_billing`)
- `packages/server/src/runtime/PostgresClusterRuntime.ts` (`listPostgresViewSnapshotIdsStatement`, `listPostgresWorkspaceAnalyticsViewIds`, `listPostgresWorkspaceAdsViewIds`, `listPostgresAdTokenWorkspaceIds`, `prunePostgresDomainRetentionOnce`, `DOMAIN_REWRITE_RETENTION_MS`)
- `packages/e2e/test/postgres-persistence.test.ts` (live PostgreSQL 18 V1 purge, active-post aged-event trimming, same-day 29d cutoff crossing, bounded `rw:`/`revised:` cleanup, interrupted purge retry, and `listDistinctWorkspaces` verification)
