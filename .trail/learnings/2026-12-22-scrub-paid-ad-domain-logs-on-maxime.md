---
title: Scrub paid ad domain logs on disconnect and map TikTok return codes before HTTP status
author: Maxime
date: 2026-12-22
branch: feat/tiktok-ads-daily-metrics
id: l-576da8c2
scope: repo
status: active
src: agent
touches:
  - ".github/test-failure-log.md"
  - packages/app/src/features/ads/AdsView.ts
  - packages/app/src/features/review/ClientConnectView.ts
  - packages/app/test/app-ui-audit-regressions.test.ts
  - packages/domain/src/Peal.model.ts
  - packages/domain/src/ads/AdAccount.aggregate.ts
  - packages/domain/src/ads/Ads.model.ts
  - packages/domain/src/analytics/Analytics.model.ts
  - packages/domain/test/AdsAndAnalytics.story.test.ts
  - packages/e2e/test/postgres-persistence.test.ts
---

## Decided
- Paid ad metrics live in the `@alchemy.run/domain` log (`AdCampaignSnapshot`, `WorkspaceAnalytics.paidCampaigns`, `AdAccountMonthSpendSynced`, and `AdAccountConnected` name/external ID), not only in `peal_analytics_snapshots`. On disconnect, `pruneDomainPaidDataOnce` runs BEFORE `pruneAnalyticsSnapshots` in `runScheduledJobRetentionOnce`: step 1 deletes any leftover ad token for a `disconnected` account so `paid_ad` rows go in the same sweep, step 2 runs `PurgeAdCampaignSnapshot` (`delete: true`), and step 3 runs `ScrubDisconnectedAdAccount` (keyed `scrub_disconnected:<YYYY-MM-DD>`, returning the event untouched once already scrubbed so subsequent days are zero-change no-ops) while keeping `WorkspaceAnalytics` at `version: 1`.
- TikTok Business API returns numeric return codes (`40001`, `40002`, `40100`, `40105`, `50000`, etc.) in HTTP 200 JSON bodies rather than HTTP status codes. Map `TiktokBusinessError` return codes explicitly in `classifyTikTokSdkError` before the shared classifier, and bound `classifyAdErrorByStatus` to `status >= 500 && status < 600` so 5-digit return codes are never mistaken for 5xx server errors (`network_error`).
- Always include `campaign_status IN ["STATUS_ALL"]` on TikTok synchronous reports (`report/integrated/get`) so deleted campaigns stay in month-to-date spend totals, and sum `complete_payment + total_purchase + onsite_total_purchase` (and `total_complete_payment_rate + total_purchase_value + onsite_total_purchase_value` as money amounts) for `purchase` instead of generic `conversion`.

## Tried and ruled out
- Relying on `classifyAdErrorByStatus` with `status >= 500` for TikTok SDK errors: treated `40001` (permission denied) and `40002` (invalid request) as `network_error`.
- Running `pruneDomainPaidDataOnce` after `pruneAnalyticsSnapshots`: delayed deleting `paid_ad` snapshot rows by an extra hour whenever a REST disconnect left an encrypted ad token behind.
- Always constructing a fresh `AdAccountConnected` inside `ScrubDisconnectedAdAccount`: would report `changed > 0` on every subsequent UTC day even after an account was already scrubbed.

## In the code:
- `packages/server/src/adapters/ads/AdAdapter.ts` (`classifyAdErrorByStatus` bounded to `500..599`)
- `packages/server/src/adapters/ads/TikTokAdsAdapter.ts` (`classifyTikTokSdkError`, `collectReportRows`, `fetchDailyCampaignMetrics`, `resolveTikTokConversions`)
- `packages/domain/src/ads/AdAccount.aggregate.ts` (`ScrubDisconnectedAdAccount`)
- `packages/domain/src/analytics/Analytics.model.ts` (`PurgeAdCampaignSnapshot`)
- `packages/server/src/workers/DomainPaidRetention.ts` (`pruneDomainPaidDataOnce`)
- `packages/server/src/workers/WorkerSupervisor.ts` (`runScheduledJobRetentionOnce`)
- `packages/server/src/workers/MetricsSyncWorker.ts` (`handleTikTokUpstreamRevocation`)
- `packages/e2e/test/postgres-persistence.test.ts` (live PostgreSQL 18 proof)
