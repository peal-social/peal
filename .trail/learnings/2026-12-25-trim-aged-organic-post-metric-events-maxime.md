---
title: Trim aged organic post metric events daily when syncedAt passes the cutoff day
author: Maxime
date: 2026-12-25
branch: perf/daily-organic-metric-trim
id: l-16955be7
scope: repo
status: active
src: agent
touches:
  - packages/server/src/workers/DomainAnalyticsRetention.ts
  - packages/server/test/organic-snapshots-retention.test.ts
  - packages/e2e/test/postgres-persistence.test.ts
---

## Decided
- In `pruneAgedActiveOrganicPostEvents` (`packages/server/src/workers/DomainAnalyticsRetention.ts`), compute `dayStartMs = Math.floor(cutoffMs / ANALYTICS_DAY_MS) * ANALYTICS_DAY_MS` and `dayCutoffMs = dayStartMs + ANALYTICS_DAY_MS` (the exclusive end of `cutoffMs`'s UTC day, invariant across all milliseconds of that UTC day including exact `00:00:00.000Z`).
- When the post's latest `syncedAtMs` is at or after `dayCutoffMs`, run `PruneExpiredOrganicPostMetrics` once per UTC day using `cutoff = dayCutoffMs` and a day-scoped rewrite ID `prune_aged:<platform>:<YYYY-MM-DD>`. Events on the cutoff UTC day are trimmed up to 24h early (never past 29d/90d + 1 sweep), and the post's latest event is guaranteed to survive because `event.syncedAt < dayCutoffMs` is false for `syncedAtMs >= dayCutoffMs`.
- When `syncedAtMs` is missing or `< dayCutoffMs` (at most one day per quiet post right before full expiry), fall back to the hourly rewrite ID `prune_aged:<platform>:<YYYY-MM-DDTHH>` and exact `cutoffMs`, guaranteeing a listed post's only remaining event is never trimmed into `Absent`.
- Track completed `rewriteId`s per `(PostMetricSnapshot service, metricKey)` in a `WeakMap` (`completedTrimRewriteIds`), updated only on rewrite success and cleared on purge: subsequent hourly sweeps in the same UTC day do 0 rewrite calls and return `0` (avoiding cached-receipt inflation in `eventsTrimmed`), while failed trims are automatically retried on the next hourly sweep. This refines the earlier hourly-only trim decision in `2026-12-22-pair-domain-compaction-with-domain-rewrite-maxime.md` while keeping its purge-before-unlist, V1 view, and `prunePostgresDomainRetentionOnce` rules intact.

## Tried and ruled out
- Rounding the cutoff down to UTC day start with a daily rewrite ID: delays deletion by up to 23 hours past the 29-day YouTube/X retention limit.
- Rounding the cutoff up to end-of-UTC-day unconditionally (ignoring `syncedAtMs`): deletes a quiet listed post's only remaining event when `syncedAtMs` is 28–29 days old, leaving the aggregate `Absent` while the post is still listed.
- Using `Math.ceil(cutoffMs / ANALYTICS_DAY_MS) * ANALYTICS_DAY_MS`: at exact UTC midnight `00:00:00.000Z`, `ceil` equals `dayStartMs` instead of `dayStartMs + ANALYTICS_DAY_MS`, which would miss events from that day while still writing that day's `prune_aged:<platform>:<YYYY-MM-DD>` marker.
- Calling `PostMetricSnapshot.rewrite` on every hourly sweep with the same daily `rewriteId` without skipping completed IDs in memory: `@alchemy.run/domain` returns the original cached `receipt.changed` on every subsequent hour, inflating `domainOrganicEventsTrimmed` by up to 24x and emitting redundant `Domain.rewrite` trace spans.

## In the code:
- `packages/server/src/workers/DomainAnalyticsRetention.ts` (`pruneAgedActiveOrganicPostEvents`, `pruneWorkspaceDomainOrganicMetrics`, `forgetAndPurgeOrganicPostMetric`, `completedTrimRewriteIds`)
- `packages/server/test/organic-snapshots-retention.test.ts` (24-sweep counting test, exact midnight/end-of-day boundary test, quiet-post hourly fallback safeguard, failed-trim retry safeguard)
- `packages/e2e/test/postgres-persistence.test.ts` (live PostgreSQL 18 daily trim, single `rw:` marker per UTC day, quiet-post survival + purge, and `prunePostgresDomainRetentionOnce` cleanup)
