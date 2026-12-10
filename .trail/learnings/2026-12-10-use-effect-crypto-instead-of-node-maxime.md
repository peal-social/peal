---
title: "Use effect/crypto instead of node:crypto for UUIDs and hashes"
author: Maxime
date: 2026-12-10
branch: fix/ads-find-unknown
id: l-806d12ab
scope: repo
status: active
src: agent
touches:
  - packages/peal-server/src/Platforms/TikTok/TikTokAdsNetwork.ts
  - packages/peal-server/src/RandomIds.ts
---

## Decided

- Use `effect/crypto` (`SecureRandom` via `packages/peal-server/src/RandomIds.ts`'s `randomUuid`, and `Digest` / `Mac`) instead of importing `node:crypto` (`randomUUID`, `createHash`) in Effect code. `effect/crypto` is runtime-portable, composable as Effect values, and includes pure-TS MD5 alongside WebCrypto SHA algorithms.

## Tried and ruled out

- Importing `createHash` and `randomUUID` from `node:crypto` in `TikTokAdsNetwork.ts`: corrected by the owner to use `effect/crypto` instead.

In the code:

- `packages/peal-server/src/RandomIds.ts`
- `packages/peal-server/src/Platforms/TikTok/TikTokAdsNetwork.ts`
