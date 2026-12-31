# Applying the Fix, Derived Artifacts, and Verification

## Before Editing Code

Read the applicable Peal guidance before writing source changes:

- `.agents/traits/` — rules for Effect and Effect UI code (lint enforces decidable rules; check the rest by hand)
- `.agents/skills/effect/SKILL.md` — Effect v4 services, layers, schemas, errors, streams, HTTP
- `.agents/skills/alchemy-domain/SKILL.md` — aggregates, commands, events, rejections, views, policies, sagas
- `.agents/skills/peal-docs/SKILL.md` — keeping docs true to source code
- `.agents/skills/tear/SKILL.md` — Tear PBT and concurrent model tests

## Fix Rules

- **Root cause, not symptom:** Change the exact defective logic located during validation. Do not hide wrong data behind a silent fallback or null-guard.
- **Minimal diff:** No unrelated refactors, renames, or reformatting. Match surrounding Effect and Effect UI conventions.
- **Zero inline suppressions:** Never add `oxlint-disable`, `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, or `as any` (enforced by `packages/utils/test/repo-invariants.test.ts`). Fix the underlying type or lint issue cleanly.
- **Update shared contracts cleanly:** When a fix needs a non-breaking optional field on a shared type/schema, add it to the source schema in `@peal/shared` or `@peal/domain` rather than casting locally.
- **Persisted `@alchemy.run/domain` aggregate state:** Any new field on persisted aggregate state **must** use `Schema.optionalKey(...)` so existing stored snapshots continue to decode. Breaking persisted state decoding or changing Drizzle/Postgres DDL (`packages/server/src/db/{schema,OperationalStoreDdl,PlatformStoreDdl}.ts`) is out of scope for automated fixes — emit `needs-team`.
- **No breaking public API or event changes:** Do not remove or rename HTTP routes, exported SDK/domain fields, event types, or CLI flags in a bug fix. If a fix requires a breaking contract change, stop and emit `needs-team`.
- **Public repo hygiene:** Synthetic Northstar data only (`sk_test_synthetic_...`), zero secrets, and never name competitors in code, comments, tests, docs, or commit/PR text.
- **Nearby unrelated bugs:** Do not fix them in the same patch; list them in Additional Context / maintainer handoff.

## Size and Path Limits (Automated / Scoped Fixes)

Check `git diff --stat` before finishing. If an automated bug fix exceeds these limits, undo only the edits you made for this fix (never run `git checkout .`, `git restore .`, `git reset --hard`, or `git clean` over pre-existing working-tree changes) and emit `needs-team`:

- At most **10 files** and **500 changed lines** (added + removed), excluding test files and generated contract/docs outputs (`packages/sdk/fern/openapi/openapi.json`, generated regions updated by `bun run docs:generate`).
- **Blocked paths (never touch in automated fixes):**
  - Any `package.json` or `bun.lock`
  - Database schema & DDL: `packages/server/src/db/schema.ts`, `packages/server/src/db/OperationalStoreDdl.ts`, `packages/server/src/db/PlatformStoreDdl.ts`
  - Repo automation & agent config: `.github/` (except adding a row at the top of `.github/test-failure-log.md`), `.agents/`, `.claude/`
  - Infrastructure & deployment: `packages/stacks/`, `Dockerfile`, `docker-compose.yaml`
  - Secrets/environment config: `.env*`, `.varlock/`, `.mcp.json`
  - Any binary files

(In interactive mode with a maintainer, follow the user's explicit scope, still observing `AGENTS.md` rules such as never mutating servers outside `packages/stacks`.)

## Derived Artifacts and Documentation

Releases use `v*` git tags and `packages/site/src/content/changelog/` (no per-PR release-note snippet files are needed). Keep derived contracts and documentation in sync in the same change:

| If the fix changed...                                                            | Required commands                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@peal/domain` or `@peal/shared` HTTP/API/event contracts                        | `bun run openapi:export && bun run fern:check && bun --cwd packages/sdk test`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Behaviour, labels, limits, permissions, endpoints, events, env vars, or defaults | `bun run docs:generate && bun run docs:impact` (follow `.agents/skills/peal-docs/SKILL.md`; update affected pages under `packages/site/src/content/docs/`, or add `Docs-Reviewed: <page>: <reason>` in the commit message after reading each listed page. In automated mode, where you never commit, `bun run docs:impact` reads `Docs-Reviewed:` trailers from `git log <base>..HEAD` via `packages/utils/src/drift-checklist.ts`, so record unchanged-but-still-true pages under `docs_reviewed` in `fix-result.json` for the downstream commit step; if `docs:impact` is the only Phase 2 failure stopping `bun run verify` before Phase 3, run `PEAL_TEST_POSTGRES_URL= bun run mutate:diff` directly — plus `bun run test:tear:browser` when `app` or `ui` is affected) |
| Any file under `packages/site`                                                   | `bun run --cwd packages/site build && bun run --cwd packages/site test && bun run site:check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Any UI screen in `packages/app` or `packages/site`                               | Verify live via `@effect/ui-devtools` MCP (`http://127.0.0.1:4774/mcp`) + `chrome-devtools-cli` (desktop + `390px` mobile, zero console/network errors, LCP/a11y check)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Any pre-existing test failure fixed along the way                                | Add a classified row at the top of the table in `.github/test-failure-log.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Verification Gate

Run from the repository root before emitting the final result:

```sh
bun run verify
trail check
```

- `bun run verify` runs `check`, `typecheck`, `fallow:audit`, `docs:impact`, and `mutate:diff` plus affected/environment-gated rings (`unit`, `prove`, `fern:check`, `docs:check`, `site:check`, `tear`, `tear-browser` when Chromium is installed or `--require-browser` is passed, `compose` when Docker is present, and `postgres` when `PEAL_TEST_POSTGRES_URL` is set). Use `bun run verify --all` only when a full sweep is requested.
- `bun run verify` does **not** run `bun run build` (except `@peal/site` when site is affected) and runs unit tests only for affected packages unless `--all` is passed; run `bun run test && bun run build` before ticking that PR checklist box.
- If a non-obvious root cause or ruled-out approach was discovered during investigation, record a concise learning with `trail note` so future sessions benefit.
- Verify `git status` contains only the fix, regression tests, required derived files, and any `.trail/learnings/` note — zero throwaway repro scripts.
