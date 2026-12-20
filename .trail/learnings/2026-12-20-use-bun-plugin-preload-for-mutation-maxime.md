---
title: Use Bun.plugin preload for mutation testing and Schema.toCodecJson for DomainSync
author: Maxime
date: 2026-12-20
branch: t3/10383c30
id: l-419f45f1
scope: repo
status: active
src: agent
touches:
  - ".fallowrc.jsonc"
  - ".github/workflows/ci.yml"
  - AGENTS.md
  - bun.lock
  - package.json
  - packages/e2e/package.json
  - packages/server/src/config/ServerConfig.ts
  - packages/server/src/http/DomainSync.ts
  - packages/server/src/http/PealHttpServer.ts
  - packages/utils/package.json
---

## Decided
- Execute diff-scoped AST mutants (`packages/utils/src/mutate-diff.ts`) in memory via `Bun.plugin` `onLoad` (`packages/utils/src/mutant-preload.ts`) with `--bail=1` and bounded worker concurrency instead of mutating repository source files on disk.
- Derive `DomainSync` command decoders from `@peal/domain` via `Schema.toCodecJson(Schema.Struct(Struct.omit(Cmd.fields, ["_tag"])))` and enable fail-loud `strictDomainSync: true` under `NODE_ENV=test` (`ServerConfig.ts`, `PealHttpServer.ts`).
- Run `bun run verify` (`packages/utils/src/verify.ts`) in 3 phases: fast static (`check`, `typecheck`), bounded-concurrency (3) test/proof/Tear worker rings, then sequential Chromium `@anomaly/tear-browser` and `mutate:diff` so Chromium never starves under Z3 + Tear CPU load.

## Tried and ruled out
- Mutating working-tree files in place with `try/finally` + `SIGINT`/`SIGTERM` restore: a `SIGKILL` (cancelled task or OOM) cannot be caught and left `if (false) return;` on disk in `DomainSync.ts`; in-memory `Bun.plugin` overrides are immune to `SIGKILL` and allow parallel workers.
- Decoding `DomainSync` command payloads with bare `Schema.Struct(Struct.omit(Cmd.fields, ["_tag"]))` without `Schema.toCodecJson`: failed on `RegisterWebhookEndpoint.secret` and `IssueApiKey.digest` because `@peal/domain` types them with `Schema.Redacted`, rejecting plain JSON strings.
- Providing `Domain.DefaultConsistency = "strong"` inside `DomainSync`'s `AcceptInvitation` `WorkspaceMembers.get` call: caused tests running `makePealRuntimeInMemory({ manual: true })` without draining projections to time out after 5s.
- Running `test:tear:browser` concurrently with all Phase 2 suites (`test:unit`, `test:prove`, `test:tear`): CPU saturation from 13 Z3 solvers + 8 Tear workers caused Chromium's 10s per-act timeout to trip.

## Watch out
- `bun run site:check` requires `packages/site/dist` to exist first; `verify.ts` runs `vp run --cache -F @peal/site build` before `site:check`.

In the code:
- `packages/utils/src/verify.ts`, `packages/utils/src/mutate-diff.ts`, `packages/utils/src/mutant-preload.ts`
- `packages/server/src/http/DomainSync.ts`, `packages/server/src/http/PealHttpServer.ts`, `packages/server/src/config/ServerConfig.ts`
- `packages/e2e/test/app-browser.system.ts`, `.github/workflows/ci.yml`
