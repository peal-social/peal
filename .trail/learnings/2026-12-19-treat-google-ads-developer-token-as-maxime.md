---
title: Treat GOOGLE_ADS_DEVELOPER_TOKEN as optional after Sep 2026 sunset
author: Maxime
date: 2026-12-19
branch: fix/google-ads-optional-dev-token
id: l-cda4057c
scope: repo
status: active
src: agent
touches:
  - packages/server/src/adapters/Registry.ts
  - packages/server/src/adapters/ads/GoogleAdsAdapter.ts
  - packages/server/src/http/OAuthConnectRoutes.ts
  - packages/server/src/http/oauth/profiles.ts
  - packages/server/test/oauth-readiness.test.ts
  - packages/site/src/content/docs/environment-variables.mdx
  - packages/utils/src/generate-docs.ts
---

## Decided

- Treat `GOOGLE_ADS_DEVELOPER_TOKEN` as an optional legacy header across `OAuthConnectRoutes.ts`, `Registry.ts`, `GoogleAdsAdapter.ts`, `profiles.ts`, and `generate-docs.ts` because Google sunset Google Ads API developer tokens on September 9, 2026 and migrated API access levels (`Test`, `Explorer`, `Basic`, `Standard`) directly to Google Cloud Console (`Google Ads API -> Access levels`).
- Do not gate `GET /api/oauth/providers`, `POST /api/oauth/:workspaceId/ads/google/start`, or `AdAdapterRegistryLive` on `Option.isSome(config.googleAdsDeveloperToken)`, because `peal-production` already has Google Ads API `Basic` access (15,000 daily production operations) and requiring a developer token falsely fails with HTTP 503 / `permission_denied` in production.
- Keep forwarding the `developer-token` HTTP header when `GOOGLE_ADS_DEVELOPER_TOKEN` is set and keep `developerTokenConfigured` in `/api/oauth/providers` so legacy configs and existing callers remain backward-compatible.

## Tried and ruled out

- Generating a new developer token in Google Ads Manager Account API Center (`ads.google.com/aw/apicenter`): ruled out because the API Center form now states it is for the App Conversion Tracking and Remarketing API only and directs Google Ads API users to Google Cloud Console Access Levels.

## Watch out

- Do not pass `requireDeveloperToken: true` in `AdAdapterRegistryLive` (`packages/server/src/adapters/Registry.ts`) or re-add a 503 gate on `Option.isNone(config.googleAdsDeveloperToken)` in `startAdOAuthFlow`, otherwise production Google Ads fails even with approved GCP Basic/Standard access.

In the code:

- `packages/server/src/http/OAuthConnectRoutes.ts`
- `packages/server/src/adapters/Registry.ts`
- `packages/server/src/adapters/ads/GoogleAdsAdapter.ts`
- `packages/server/src/http/oauth/profiles.ts`
- `packages/utils/src/generate-docs.ts`
- `packages/server/test/oauth-readiness.test.ts`
