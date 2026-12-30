# Strictly Separated Analytics, Delta Sync & Webhook DLQ

## Strict Organic vs Paid Separation

Organic social snapshots and paid ad metrics are never summed or blended (`strictSeparationInvariant: organic_and_paid_never_blended`).

- `GET /v1/analytics/posts`: strictly organic post metrics; returns HTTP `202` with `backfillPending: true` while initial historical backfill runs.
- `GET /v1/analytics/accounts`: strictly organic account-level metrics.
- `GET /v1/analytics/ads`: strictly paid campaign/adset/ad daily metrics with explicit `attributionWindow` and ISO-4217 minor units (requires `ads:read` scope).
- `GET /v1/analytics/timeseries`: one point per day between `from` and `to` (`YYYY-MM-DD`, up to 90 days). `scope=organic` returns what posts gained each day, with YouTube in its own list. `scope=paid` returns daily ad results in one list per currency and also requires `ads:read`.
- `GET /v1/analytics/delta`: incremental monotonic-cursor sync (`since` -> `nextCursor`). Without `ads:read`, `paidAdsIncluded` is `false` and `paidAds` is empty; passing `adAccountId` without `ads:read` returns `403 FORBIDDEN_SCOPE`.

## Explicit Nullability

Structurally unavailable platform metrics (for example Bluesky views/impressions or YouTube impressions) are returned as `null`, never coerced to `0`.

## Webhooks & Dead-Letter Replay

Outbound Standard Webhooks use 8-step exponential backoff (`10s` to `15h`) for transient errors, immediately quarantine non-retryable `400/401/403/404/410/422` responses to the DLQ, and support `POST /v1/webhooks/endpoints/{endpointId}/test` and `POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay`.
