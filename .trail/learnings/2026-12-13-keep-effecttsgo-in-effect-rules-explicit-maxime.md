---
title: "Keep effecttsgo -in-effect rules explicit, pin oxlint 1.96.0, and wrap EffectHostScheduler rounds"
author: Maxime
date: 2026-12-13
branch: chore/effect-tooling
id: l-f1d2a845
scope: repo
status: active
src: agent
touches:
  - ".agents/skills/effect/LICENSE"
  - ".agents/skills/effect/SKILL.md"
  - ".agents/skills/effect/references/CACHING.md"
  - ".agents/skills/effect/references/CONFIG.md"
  - ".agents/skills/effect/references/HTTP_CLIENTS.md"
  - ".agents/skills/effect/references/SCHEDULING.md"
  - ".agents/skills/effect/references/SCHEMA.md"
  - ".agents/skills/effect/references/SERVICES_LAYERS.md"
  - ".agents/skills/effect/references/STREAMS.md"
  - ".agents/skills/effect/references/TESTING.md"
---

## Decided

- Keep all six `effecttsgo/*-in-effect` rules (`crypto-random-uuid-in-effect`, `global-date-in-effect`, `global-fetch-in-effect`, `global-random-in-effect`, `global-timers-in-effect`, `process-env-in-effect`) explicitly set to `"error"` in `oxlint.effect.config.ts`. In `@effect/tsgo@0.77.1`, `strict.json` dropped their default severity to `"off"`, and the base rules (`global-date`, etc.) are disjoint and only check outside Effect generators.
- Hash both `tsc --version` and `tsrs --version` in `nx.json` `targetDefaults.typecheck.inputs` so Nx never replays a stale cache after a `tsrs` or `@effect/tsgo` update.
- Keep `oxlint@1.96.0` + `ultracite@8.3.1` until the `oxlint@1.97.0` crash in `SourceCode.getNodeByRangeIndex` under `anti-slop/require-readable-spacing` is fixed upstream.
- In Tear concurrent Effect model tests (`*.tear.ts`) using `EffectHostScheduler`, implement `round(app, actions)` by calling `sched.run(...)` once per action via `Promise.all` (so `running.length` reaches `expectedCalls()`), coordinate any virtual-clock advance with a per-round `Deferred`, and register `crypto.subtle.digest` via `sched.trackLocalIo` (capturing the raw binding once at module load).

## Tried and ruled out

- Upgrading to `oxlint@1.97.0` + `ultracite@8.3.2`: crashed on `packages/peal-sdk/src/client.ts` with `TypeError: Cannot read properties of undefined (reading 'start')` inside `oxlint/dist/lint.js:486`.
- Wrapping `round(actions)` in a single `sched.run(Effect.forEach(...))`: timed out after 10s because `EffectHostScheduler` waits for `expectedCalls() === actions.length` separate `sched.run` invocations per round.
- Copying rules from `devinjameson/effect-traits` was ruled out at first because that repo has no `LICENSE` file. Superseded on 2026-12-27: Maxime says its author stated on X that the traits are open source and the licence file is still to come, so copying is fine. `NOTICE` records the source and commit.

## In the code:

- `oxlint.effect.config.ts`, `nx.json`, `package.json`, `scripts/oxlint-peal-design.ts`, `packages/peal-server/test/Public/Idempotency.tear.ts`, `packages/peal-server/test/Publishing/PostClaims.tear.ts`, `packages/peal-server/test/Webhooks/SendBudget.tear.ts`
