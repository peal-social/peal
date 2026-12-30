# Developing Peal

Reference guide for Peal's flattened 14-package monorepo, Bun + Vite+ (`vp`)
toolchain, Effect 4 + `@effect/tsgo` + `tsrs` checks, and testing discipline.
Read [CONTRIBUTING.md](CONTRIBUTING.md) first for general contribution rules.

## Architecture

A Bun workspace orchestrated by Vite+ (`vp`) and written in strict TypeScript
with [Effect 4](https://effect.website) and Alchemy (`@alchemy.run/*`):

| Package                                 | Role                                                                                                                                                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/shared`](../packages/shared) | Apache-2.0 shared branded IDs, 8-platform PostText/media rules, Ads schemas, flat USD pricing rate card, and Standard Webhooks                                                                                  |
| [`packages/skills`](../packages/skills) | Apache-2.0 agent skill & plugin manifests (`@peal-social/skills`)                                                                                                                                               |
| [`packages/sdk`](../packages/sdk)       | Fern SDK config ([`packages/sdk/fern/generators.yml`](../packages/sdk/fern/generators.yml), `org: peal`), OpenAPI 3.1 exporter, and contract suite generating external Apache-2.0 TypeScript & Python SDK repos |
| [`packages/domain`](../packages/domain) | 7 lean `@alchemy.run/domain` models (`access`, `accounts`, `publishing`, `reviews`, `ads`, `analytics`, `billing`)                                                                                              |
| [`packages/server`](../packages/server) | Effect HTTP API, Effect Cluster, Drizzle (Effect), Better Auth, 8 social + 4 ads adapters, curated 18-tool Remote MCP, PostHog server capture                                                                   |
| [`packages/ui`](../packages/ui)         | Split subpath exports: `./tokens`, `./icons`, `./ascii`, `./marketing` (Astro), `./app` (Effect UI primitives + shadcn-style shell)                                                                             |
| [`packages/app`](../packages/app)       | Effect UI webapp (Vite 8 + `@effect/ui-devtools` + `@alchemy.run/domain/EffectUI` persistence + PostHog)                                                                                                        |
| [`packages/cli`](../packages/cli)       | Official CLI (`@peal-social/cli`)                                                                                                                                                                               |
| [`packages/emails`](../packages/emails) | Transactional emails. `bun run --cwd packages/emails preview` writes them all to `.local/emails`                                                                                                                |
| [`packages/site`](../packages/site)     | Unified Astro 7 site (marketing, docs, blog, platform specs, OpenAPI reference) and site verification scripts (`packages/site/scripts`)                                                                         |
| [`packages/stacks`](../packages/stacks) | Alchemy Infrastructure-as-Effect stacks                                                                                                                                                                         |
| [`packages/e2e`](../packages/e2e)       | Playwright, Chrome DevTools CLI, Effect UI DevTools MCP, and Tear suites                                                                                                                                        |
| [`packages/oxlint`](../packages/oxlint) | Custom Effect and Effect UI Oxlint JS plugins (`@peal/oxlint`)                                                                                                                                                  |
| [`packages/utils`](../packages/utils)   | Shared repo-wide tooling, docs generator, drift gates, PR artifacts, and repository invariant tests                                                                                                             |

Rules are enforced in [AGENTS.md](../AGENTS.md), [`oxlint.config.ts`](../oxlint.config.ts),
[`oxfmt.config.ts`](../oxfmt.config.ts), and [`packages/utils/test/repo-invariants.test.ts`](../packages/utils/test/repo-invariants.test.ts).
Read a framework's source in `node_modules/<package>/src` (Alchemy and distilled:
`packages/server/node_modules/`), at the version Peal installs.
For its tests, examples and docs, run `bun run references`: it clones each framework
into `.local/references/` of the main checkout, so every git worktree shares one copy.

## Setup & Checks

You need Git, Bun (the version in [`.bun-version`](../.bun-version)), and
Node 26.13 or later.

```sh
bun install
bun run fix         # formats with Oxfmt and applies auto-fixable lint rules
bun run check       # strict effect-tsgo patch check + oxfmt --check + effect-tsgo oxlint (--deny-warnings)
bun run typecheck   # root tsrs --noEmit --fast + cached workspace typecheck via Vite+ (`vp run`)
bun run test        # repo-wide utils tests (invariants + Dependabot + docs) + cached workspace tests via Vite+
bun run test:tear   # concurrent Effect model tests (*.tear.ts) via @anomaly/tear
bun run test:postgres # every test that needs PostgreSQL; set PEAL_TEST_POSTGRES_URL and have the PostgreSQL 18 client tools
bun run test:live:stripe # buys and refunds a plan with a Stripe sandbox; set STRIPE_SANDBOX_KEY. Not in CI
bun run mutate:diff # changes the high-risk lines you touched, one at a time, and checks that a test fails
bun run build       # cached workspace build via Vite+ (`vp run`)
```

`mutate:diff` scores the mutants that the tests decided. One whose tests run out of
time is reported as undecided and counts neither way. The gate fails when mutants
ran and none was decided. Each mutant gets 2.5 times what the package's tests take
without it, unless you set `--timeout-ms`.

CI splits the mutants over up to 10 machines (`--plan`, then `--shard 1/4 --report
<file>` on each) and scores all of them at once (`--summarize <folder>`).

`bun install` runs [`packages/utils/src/patch-typescript.ts`](../packages/utils/src/patch-typescript.ts)
to patch `typescript`, `tsrs`, `oxlint`, and `oxlint-tsgolint` with
`@effect/tsgo` so Effect diagnostics run directly in the compiler, linter, and
editor. Install [`hk`](https://hk.jdx.dev) to run the git hooks configured in
[`hk.pkl`](../hk.pkl).

[`packages/server/patches`](../packages/server/patches) holds changes to third-party packages, listed under
`patchedDependencies` in `package.json`. Bun applies each one to the exact version it names. When you update
such a package, remove its patch, and run the tests to see whether the new version still needs it:

- `@alchemy.run/domain`: a view added after a rewrite or a compaction removed the last events of an
  aggregate was never built, and the server kept trying at full speed. `emptied-logs.test.ts` covers it.
- `@distilled.cloud/meta-business`: adds `creative_id` to `AdCreative`, which creating an ad from an
  existing creative needs. It covers the types and `src`, which Bun runs, not the bundled `lib/*.js` that
  Node would load. `platform-adapters-readiness.test.ts` covers it.
- `z3-solver`: drops an Emscripten debug assertion in `getWasmTableEntry(funcPtr)`
  (`assert(wasmTable.get(funcPtr) == func, ...)`) that re-checks the Wasm function table on every
  indirect solver call and slows formal proofs by ~30%. `z3-solver` is pinned by `@alchemy.run/domain`;
  when an upgrade ships without that check in `build/z3-built.js`, drop this patch and confirm
  `bun run test:prove` stays fast.

## Analytics & Chat on the Site

`packages/site` measures visits with PostHog and Google Analytics, for visitors who accept. The Google
Analytics ID is in `src/lib/site-analytics.ts`, so every deploy has it. The PostHog key comes from the
repository variable `POSTHOG_PUBLIC_KEY`, which the deploy passes on as `PUBLIC_POSTHOG_KEY`.

The site only measures `peal.social`, so previews, staging, and your machine count nothing. The dev
server shows the question so you can check it, and starts nothing. If you change what the site loads or
stores, update both policies in `src/pages/legal` with it.

## Live Platform Connections

`bun run test:live` defaults to `--read-only` mode against staging (`https://staging-api.peal.social`):
it verifies health/readiness, `/v1/capabilities`, JSON `400` malformed-input handling, MCP protocol
negotiation (`2025-11-25` and `2025-06-18`) with CORS headers, `/api/oauth/providers`, connected
social and ad accounts, organic/paid analytics, and `/v1/analytics/timeseries`.

Mutating probes are strictly opt-in behind explicit flags:

- `--publish --publish-target=<platform>:<handle>` (or `PEAL_LIVE_PUBLISH_TARGET`): sends one controlled post to an explicitly named staging sandbox account and reads it back.
- `--ads-paused`: inspects paused Meta/Google ad accounts and change sheets in read-only mode (never activates live spend).
- `--review`: creates a review batch on a draft post, submits an unauthenticated visitor decision over `/api/public/review/:token`, verifies owner readback, and revokes the batch and cancels the draft post on cleanup.
- `--webhooks --webhook-endpoint=<endpointId>`: triggers a test delivery on an explicitly named webhook endpoint.

It needs `PEAL_LIVE_API_KEY` (`workspace:read` and `ads:read` for read-only; `workspace:write` and
`workspace:publish` as needed for opt-in flags). An app deployment runs it after staging, with the secret
of that name in the `staging` environment, and writes the report in the run's summary. A broken
connection is a warning there: read it before you approve production.

## Approvals & Releases

A deployment asks the owner once, before production. Publishing the npm packages
of a release asks separately, because a published version can't be replaced. The environments and rulesets are declared in
[`packages/stacks/src/global.stack.ts`](../packages/stacks/src/global.stack.ts).

| Environment    | Used by                                       | Gate                           |
| -------------- | --------------------------------------------- | ------------------------------ |
| `site-preview` | Pull request site previews, and their cleanup | Owner approval                 |
| `stacks-plan`  | Pull request plans                            | Owner approval                 |
| `deploy-plan`  | The plan of each deployment                   | `main` or `v*`, no approval    |
| `staging`      | Staging deployments                           | `main` or `v*`, no approval    |
| `production`   | Production deployments                        | Owner approval, `main` or `v*` |
| `npm-release`  | npm packages                                  | Owner approval, `v*` only      |
| `stacks-drift` | Daily drift checks                            | `main` only, no approval       |
| `publish`      | Container images and SDKs                     | `main` or `v*`, no approval    |

A preview or plan runs the pull request's own code with that credential, so read
the diff, dependencies included, before you approve it.

Before you approve production, read the summary of the run. It shows the
production plan of `site`. A production plan of `app` or `telemetry` needs
production secrets, which stay behind the approval, so for those it shows the
staging plan, made from the same commit and image. Production can change more
than that: whatever an earlier deployment changed on staging only, and anything
edited by hand. `global` and `uptime` have no staging: plan them locally first.

Jobs on `main` can use some of these without asking. A pull request reaches
`main` once `ci` passes and the merge queue takes it, and no review is required.
So anyone with write access can change what these jobs run.

`publish` holds `GHCR_TOKEN` and `FERN_TOKEN`. Keep both out of the repository's
own secrets, which a workflow on any branch can read. In the settings of the
`peal` package, give this repository Read access only. Then nothing but
`GHCR_TOKEN` can push an image.

Only repository admins can create, move, or delete a `v*` tag, and its commit
must already be on `main`. The plan comment on a pull request lists resource
actions only. To see the property changes, run `alchemy plan --detailed` locally.

## Browser & DevTools Verification (Web & Site PRs)

Every PR touching `packages/ui`, `packages/app`, or `packages/site` must be
verified live using both:

1. **Effect UI DevTools MCP** (`@effect/ui-devtools`, mounted at
   `http://127.0.0.1:4774/mcp` and configured in [`.mcp.json`](../.mcp.json)).
2. **Chrome DevTools CLI** (`chrome-devtools-cli`) across desktop and 390px
   mobile viewports, confirming zero console/network errors, Core Web Vitals
   (LCP), and accessibility checks.
