---
title: "TikTok Ads OAuth has no account picker, may invalidate prior tokens, and needs cross-workspace check before revoke"
author: Maxime
date: 2026-12-22
branch: feat/tiktok-ads-connect
id: l-4df0d9d0
scope: repo
status: active
src: agent
touches:
  - ".github/test-failure-log.md"
  - packages/app/src/api/PealBackendClient.ts
  - packages/app/src/app/handlers/connections.ts
  - packages/app/src/app/handlers/shared.ts
  - packages/app/src/app/views/AppWorkspaceRouter.ts
  - packages/app/src/features/ads/AdsView.ts
  - packages/app/src/features/review/ClientConnectView.ts
  - packages/app/test/app-ui-audit-regressions.test.ts
  - packages/server/src/adapters/ads/TikTokAdsAdapter.ts
  - packages/server/src/auth/AuthService.ts
---

## Decided
- TikTok's consent screen grants access to all ad accounts the user can reach and offers no account picker, so `resolveTikTokAdAccountProfile` picks the first advertiser ID not yet connected in the workspace (skipping closed/unshared `40300`/`40001` accounts up to 4 attempts) before falling back to an already-connected account for reconnect.
- Because TikTok's authentication FAQ states a new `access_token` call may invalidate the previous token, `repairTikTokSiblingTokens` probes other TikTok ad accounts in the same workspace covered by the new grant and swaps in the new token only when TikTok rejects the old one (`auth_expired`), leaving still-valid tokens untouched.
- On `DisconnectAdAccount`, `DomainSync` deletes the account's credential row first and then calls `revokeTikTokAdsTokenIfUnused`, which scans every workspace's TikTok ad tokens (`listDistinctTokenWorkspaces`) and calls `revoke_token` only when no other account in any workspace still holds that exact token. If the scan cannot complete or exceeds the 5-second budget, Peal skips revocation and logs a warning so disconnect never fails or revokes a shared token.
- Keep `tiktokAdsToken.ts` separate from `tiktokAdvertisers.ts` so `DomainSync` imports only `tiktokAdsToken.ts` and never creates an import cycle through `TikTokAdsAdapter` -> `HttpHelpers`.

## Tried and ruled out
- Calling `revoke_token` whenever an account disconnects without scanning all workspaces: would break another workspace or sibling account sharing the same long-term token and cause MetricsSyncWorker to delete their paid metrics.
- Always overwriting sibling tokens on a new authorization: a newer authorization could carry narrower permissions than a still-working token.

## In the code:
- `packages/server/src/http/oauth/tiktokAdsToken.ts` (`exchangeTikTokAdsCode`, `revokeTikTokAdsTokenIfUnused`)
- `packages/server/src/http/oauth/tiktokAdvertisers.ts` (`resolveTikTokAdAccountProfile`, `repairTikTokSiblingTokens`)
- `packages/server/src/http/OAuthConnectRoutes.ts`
- `packages/server/src/http/DomainSync.ts`
