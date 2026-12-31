# Writing and Running Regression Tests

Follow `.agents/traits/test-each-behaviour-at-its-cheapest-depth.md` and `AGENTS.md`: test each behavior once at the cheapest depth that catches the bug.

## Core Testing Rules

- **Name the discriminating change first:** Before adding a test, name a concrete code change that makes the new test fail while the closest cheaper test still passes. If none exists, strengthen the cheaper test instead.
- **No pure change-detectors:** Never assert literal Tailwind utility strings outside design tokens, engine-specific `Intl`/ICU formatting, static re-export identity checks, or full HTML/DOM snapshots.
- **Assert exact error tags/reasons:** Assert the exact `_tag` / `Effect.flip` failure or rejection reason (per `.agents/traits/test-effects-with-effect-vitest.md`; use `.agents/traits/match-failures-by-tag.md` for production error matching); never assert bare `Exit.isFailure`.
- **Protected test categories:** Never delete, weaken, or skip tests for **authorization, privacy, migrations, money/spend ceilings, or concurrency**.
- **Synthetic data only:** Use synthetic Northstar fixtures (`sk_test_synthetic_...`). Never copy reporter emails, tokens, handles, or customer posts, and never name competitors.
- **Extend nearby suites first:** Add to an existing test file covering the same module/aggregate/screen when one exists; match its harnesses and naming (see `.agents/traits/name-test-harnesses-by-kind.md`).

## Choose the Test Layer

Reach for the cheapest layer first:

| Bug lives in                                                                    | Test layer                                              | Location                                                                                                                                                       | Run command                                                                                                         |
| ------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Pure schemas, limits, pricing, webhooks (`@peal/shared`)                        | Unit / PBT (`@anomaly/tear/pbt`)                        | `packages/shared/test/*.test.ts`                                                                                                                               | `bun test packages/shared/test/<file>`                                                                              |
| Domain aggregates, commands, policies, projections (`@peal/domain`)             | Story (`*.story.test.ts`), policy, PBT                  | `packages/domain/test/*.test.ts`                                                                                                                               | `bun test --preload ./packages/utils/src/test-preload.ts packages/domain/test/<file>`                               |
| Formal domain invariants (spend ceilings, state machines)                       | Z3 SMT proof                                            | `packages/domain/prove/*.prove.test.ts`                                                                                                                        | `bun run test:prove <FileFilter>`                                                                                   |
| Server adapters, HTTP/REST/MCP handlers, workers, memory store (`@peal/server`) | Unit / integration / PBT                                | `packages/server/test/*.test.ts`                                                                                                                               | `bun test --preload ./packages/utils/src/test-preload.ts packages/server/test/<file>`                               |
| Concurrent Effect worker races, leases, retries, supervisors                    | Tear worker model (load `.agents/skills/tear/SKILL.md`) | `packages/server/test/*.tear.ts`                                                                                                                               | `bun run test:tear`                                                                                                 |
| PostgreSQL 18 SQL, locks, transactions, durability                              | Live Postgres persistence                               | `packages/{server,e2e}/test/*.test.ts` reading `PEAL_TEST_POSTGRES_URL` (auto-discovered by `packages/utils/src/run-postgres-tests.ts`)                        | `PEAL_TEST_POSTGRES_URL=<url> bun run test:postgres`                                                                |
| Distributed/concurrency protocol invariants                                     | TLA+ specification                                      | `packages/server/tla/*.tla.ts`                                                                                                                                 | `bun run test:tla`                                                                                                  |
| UI primitives & design tokens (`@peal/ui`)                                      | Effect UI Story / Scene                                 | `packages/ui/test/*.test.ts`                                                                                                                                   | `bun test --preload ./packages/utils/src/test-preload.ts packages/ui/test/<file>`                                   |
| Web app update logic, bindings, flows (`@peal/app`)                             | Effect UI Story / Scene / Play (`--isolate` required)   | `packages/app/test/*.test.ts`                                                                                                                                  | `bun test --isolate --preload ./packages/utils/src/test-preload.ts packages/app/test/<file>`                        |
| Real browser focus, DOM lifetime, bundle, replay masking                        | `@anomaly/tear-browser` + Playwright Chromium           | Extend `packages/e2e/test/{app-bundle,app-server,replay-masking}.browser.ts` or `app-browser.system.ts`; the script lists its files, so a new one does not run | `bun run test:tear:browser`                                                                                         |
| Marketing site, MDX docs, links, snippets (`@peal/site`)                        | Build + unit + link/snippet/hygiene + smoke             | `packages/site/test/*.test.ts`                                                                                                                                 | `bun run --cwd packages/site build && bun run --cwd packages/site test && bun run site:check && bun run site:smoke` |
| CLI, emails, SDK, skills, oxlint, stacks                                        | Package unit suite                                      | `packages/<pkg>/test/*.test.ts`                                                                                                                                | `bun run --cwd packages/<pkg> test`                                                                                 |
| Cross-package journeys (`@peal/e2e`)                                            | E2E harness                                             | `packages/e2e/test/*.test.ts`                                                                                                                                  | `bun test --preload ./packages/utils/src/test-preload.ts packages/e2e/test/<file>`                                  |
| Repo invariants, doc generation, verify tooling (`@peal/utils`)                 | Utils & invariant tests                                 | `packages/utils/test/*.test.ts`                                                                                                                                | `bun test ./packages/utils/test/<file>`                                                                             |

Filter a single test by name with `-t "<test name>"` on any `bun test` command.

For `@peal/app` or `@peal/site` UI/accessibility bugs, also verify live via both `@effect/ui-devtools` MCP (`http://127.0.0.1:4774/mcp`) and `chrome-devtools-cli` at desktop and `390px` mobile viewports (zero console/network errors, LCP/a11y check).

If a live Postgres or Chromium layer cannot run in the current environment, still write the appropriate test, add the closest unit/Story/Scene test that can run locally, and document clearly what could not run. In automated mode, if the regression test itself could not run, emit `status: "needs-team"`; if the regression test ran and passed and `bun run verify` only skipped an environment-gated ring (e.g. Postgres or Chromium), record each skipped layer in `verification.skipped_layers` and in `pr-body.md`.

## Writing the Test

- Name the test for the expected behavior after the fix (e.g. `"preserves the post time zone when rescheduling across a DST boundary"`).
- Cover both the reported scenario and the highest-risk sibling case found during validation.
- Assert observable behavior (returned payload, stored state, emitted events, exact rejection/error tag, rendered accessible output) rather than private internals.
- Keep comments out of test bodies unless explaining a non-obvious concurrency or protocol setup; bug history belongs in the PR body.

## Confirm It Fails for the Right Reason

Run the new test on the unfixed branch and inspect the failure output:

- **Good:** Assertion failure whose received value or error tag matches the reported symptom.
- **Bad:** Syntax/import error, `TypeError` in test setup, wrong fixture wiring, or timeout unrelated to the bug — fix the test and re-run until it fails for the right reason.

Record the exact received vs expected output and command run; include them in the PR body / `fix-result.json`.

## After the Fix

1. Re-run the new test(s) — must pass.
2. Re-run the full enclosing test file — must pass.
3. Run the full change-aware verification gate from the repo root:
   ```sh
   bun run verify
   ```
   (`bun run verify` runs `check`, `typecheck`, `fallow:audit`, `docs:impact`, and `mutate:diff` plus affected/environment-gated rings: `unit`, `prove`, `fern:check`, `docs:check`, `site:check`, `tear`, `tear-browser` when Chromium is installed or `--require-browser` is passed, `compose` when Docker is present, and `postgres` when `PEAL_TEST_POSTGRES_URL` is set.)
4. If an unrelated test fails, check whether it already fails on the base branch before changing it. Whenever you fix a test failure, add a classified row at the top of the reverse-chronological table in `.github/test-failure-log.md` classifying it as `caught-regression`, `test-bug`, or `change-detector`.
