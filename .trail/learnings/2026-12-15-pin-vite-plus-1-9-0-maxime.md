---
title: "Pin vite-plus 1.9.0 with oxlint 1.96.0, pass vp run flags before task, and keep .eslintignore for .repos"
author: Maxime
date: 2026-12-15
branch: rewrite/v2
id: l-ff0007b7
scope: repo
status: active
src: agent
touches:
  - ".agents/plugins/marketplace.json"
---

## Decided
- Pin `vite-plus@1.9.0` alongside `@effect/tsgo@0.78.0`, `oxlint@1.96.0`, `oxlint-tsgolint@7.0.2009`, `tsrs@7.1.0-rc.3`, and `typescript@7.0.2` in root `package.json`. `vite-plus@1.9.0` depends on `oxlint@1.96.0` and `tsrs@7.1.0-beta.tsrs7`, both natively patched by `@effect/tsgo@0.78.0`, avoiding the `oxlint@1.97.0` crash under `ultracite@8.3.1`.
- Put `--cache` and `-F './packages/*'` BEFORE the task name in `vp run` commands (`vp run --cache -F './packages/*' typecheck`). Placing flags after the task name forwards them as CLI args to `tsrs`/`tsc` (causing `TS5023`) and `-r` recurses into the root script itself.
- Keep `.eslintignore` containing `.repos/` at repository root so Oxlint skips `.repos/` before traversing nested configs (`.repos/vendor/effect/.oxlintrc.json` references `@effect/oxc/oxlint` which is not installed in this workspace).

## Tried and ruled out
- Installing `vite-plus@1.10.0`: pulls `oxlint@1.97.0`, which splits from root `oxlint@1.96.0`.
- Removing `.eslintignore`: caused `effect-tsgo --tsrs-lint oxlint` to traverse `.repos/vendor/effect/.oxlintrc.json` and fail trying to load `@effect/oxc/oxlint`.
- Running `vp run -r typecheck --cache`: forwarded `--cache` to `tsrs` and triggered recursive root execution.

## In the code:
- `package.json`, `vite.config.ts`, `.eslintignore`, `oxlint.config.ts`, `scripts/patch-typescript.ts`
