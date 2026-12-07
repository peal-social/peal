---
title: "Pruning low-value tests keeps the ones that guard who may do what, even when they look like snapshots"
author: Maxime
date: 2026-12-07
branch: t3/delete-low-value-tests
cost: { minutes: 1, tokens: 1515 }
id: l-10526fff
scope: repo
status: active
src: agent
touches:
  - packages/peal-mcp/test/PealMcp.test.ts
  - packages/peal-ui/test/tokens.test.ts
  - packages/peal-domain/publishing/test/PersonalData.test.ts
  - packages/peal-domain/analytics/test/Engagement.story.test.ts
  - packages/peal-server/test/Platforms/GoogleAdsWrite.test.ts
  - scripts/run-tests.ts
  - packages/peal-domain/billing/src/Period/Thresholds.ts
  - packages/peal-domain/billing/test/Thresholds.test.ts
---

## Decided

- 2026-12-07 the owner asked to delete low-value tests (snapshots, renders, copy/class names, was-it-called, over-mocked, trivial, duplicates) and justify every survivor with a specific bug. Eight agents pruned disjoint slices; the lead re-checked every deletion that touched authorization, privacy, migrations or concurrency against `.github/test-failure-log.md`'s rule (never delete those).
- Restored after review: the MCP tool-name list (snapshot-shaped, but the only test that fails if `listing()` exposes a person's or staff command beyond the hand-kept allowlists); CountedPlatforms' `analytics:read` refusal (only auth test of that query); PersonalData with `workspaces: []` (empty filter turning into "every post" is a classic leak); the light/dark neutral rows of tokens.test (theme.ts feeds the browser theme-color from design-tokens neutrals).

## Tried and ruled out

- Deleting the MCP list as a plain snapshot: the annotations/import test left behind doesn't catch an over-broad tool listing.

## Watch out

- GoogleAdsWrite's old "refuses writes when writeEnabled is false" was vacuous (the HTTP stub dies, and a die is a failure too). Replaced by a test on `makeGoogleAdsManagement` that asserts the exact `readOnly` refusal and that `accessFor` is never reached; assert the exact failure, never `Exit.isFailure`.
- `capCrossings`' `cap <= 0` guard was redundant (the strict `before * 100 < share * cap` already tells nothing for a zero cap), so a mutation of it could not be caught; it was removed and `Thresholds.test.ts` pins the comparison.
- Deleting tests makes knip report source files only those tests imported. Nine peal-web modules left behind by the Effect UI migration (2026-12-03/05) were kept alive only by their tests; they were deleted with them. The n8n Trigger node is not dead: n8n loads it through package.json's `n8n.nodes`, so it is now a knip entry instead of relying on a test import.
- Mutation check on 30 random kept tests: 29 caught their named bug. Thresholds "a cap of nothing is never told" cannot reach `capCrossings` with a zero cap (Bound refuses first), so it only guards Bound's zero-cap handling.
- Local test runs need the root preload: run from the repo root (`bun scripts/run-tests.ts`) or pass `--preload ../../scripts/test-preload.ts`; per-package `bun test` skips bunfig.toml and fails with "Export named 'assert' not found".

In the code:

- packages/peal-mcp/test/PealMcp.test.ts, packages/peal-ui/test/tokens.test.ts, packages/peal-domain/publishing/test/PersonalData.test.ts, packages/peal-domain/analytics/test/Engagement.story.test.ts
- .github/ci-test-timings.json keys must be dropped for deleted test files
- knip.config.ts: peal-n8n entries nodes/**/\*.node.ts and credentials/**/*.credentials.ts
