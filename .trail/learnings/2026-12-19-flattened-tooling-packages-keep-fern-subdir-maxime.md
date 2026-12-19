---
title: "Flattened tooling packages keep Fern subdir, fileURLToPath plugins, and uncached utils tests"
author: Maxime
date: 2026-12-19
branch: t3/cf147fa2
id: l-e1de80e7
scope: repo
status: active
src: agent
touches:
  - ".dockerignore"
  - ".github/CODEOWNERS"
  - ".github/CONTRIBUTING.md"
  - ".github/DEVELOPMENT.md"
  - ".github/PULL_REQUEST_TEMPLATE.md"
  - ".github/workflows/app-images.yml"
  - ".github/workflows/ci-docs-drift.yml"
  - ".github/workflows/ci.yml"
  - ".github/workflows/codeql.yml"
  - ".github/workflows/deploy.yml"
---

## Decided
- Keep Fern configuration inside `packages/sdk/fern/` and invoke it with `bun run --cwd packages/sdk <script>` (or `working-directory: packages/sdk` in CI). Fern CLI (`fern-api@5.250.0`) hardcodes `findUp("fern", { type: "directory" })` with no `--cwd` or env override, and Bun 1.4.5 requires `bun run --cwd <dir> <script>` rather than `bun --cwd <dir> run <script>` (which prints help and exits 0 without running).
- Wire `jsPlugins` in `oxlint.config.ts` with `fileURLToPath(new URL("packages/oxlint/src/...", import.meta.url))` instead of bare `@peal/oxlint/*` package specifiers. Oxlint loads plugins via `import()` under Node 26, whose native type-stripping rejects `.ts` files under `node_modules/`.
- Omit a `"test"` script from `packages/utils/package.json` and run `bun test ./packages/utils/test/` uncached in root `package.json` `test:unit` before `vp run --cache -F './packages/*' test`. Cross-repo tests (`repo-invariants.test.ts`, `subtrees.test.ts`, `generate-docs.test.ts`, `drift-scope.test.ts`) read files across the whole repository, so `vp` per-package caching would return false cache hits when other packages change.
- Keep `packages/utils/src/lib/cli.ts`, `git.ts`, `markdown.ts`, `repo.ts`, `drift-scope.ts`, and `drift-checklist.ts` free of external npm imports so `.github/workflows/ci-docs-drift.yml` continues running with `install: "false"`.

## Tried and ruled out
- Putting `fern.config.json` directly at `packages/sdk/fern.config.json` or invoking `bun --cwd packages/sdk run <script>`: Fern fails with `Directory "fern" not found.` and Bun silently prints help and exits 0.
- Importing `effect/Predicate` in `packages/utils/src/lib/cli.ts`: broke `ci-docs-drift.yml` zero-install execution; typing `ScriptFlagOptions` as `ParseArgsOptionsConfig` from `node:util` keeps zero external deps and passes `tsrs` + `oxlint`.

## In the code:
- `packages/sdk/fern/fern.config.json`, `packages/sdk/package.json`, `package.json` (`openapi:export`, `fern:check`, `test:unit`)
- `oxlint.config.ts`, `oxfmt.config.ts`, `packages/oxlint/package.json`
- `packages/utils/package.json`, `packages/utils/src/lib/cli.ts`, `.github/workflows/ci-docs-drift.yml`
