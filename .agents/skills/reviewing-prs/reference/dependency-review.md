# Dependency-Update PR Review

How to review PRs that bump Bun workspace dependencies, GitHub Actions pins, or
Docker base images (Dependabot, Renovate, or manual dependency bumps). Do not
nag bots for PR template prose or block on `bun.lock` diff size. Instead:

1. Enumerate changed packages/actions/images and exact version deltas.
2. Check Peal's pinning, override, cooldown, patch, and license invariants.
3. Read upstream release notes / changelogs across the bumped range.
4. Classify each bump (`hard breaking`, `behavior change`, `safe`) and map
   non-trivial changes to **Peal's actual call sites** so `@maximebrmd` knows
   exactly what to test.

## When This Flow Applies

Treat a PR as a dependency-update PR when **any** of these hold:

- Author is `dependabot[bot]` or `renovate[bot]`.
- PR has the `dependencies` label.
- Diff only touches `package.json`, `packages/*/package.json`, `bun.lock`,
  `packages/server/patches/*`, `.github/workflows/*.yml` or
  `.github/actions/*/action.yml` SHA pins, or `Dockerfile`,
  `docker-compose.yaml`, `packages/stacks/src/app.stack.ts`, or
  `packages/stacks/src/uptime.stack.ts` (`GATUS_BASE_IMAGE`, `CADDY_BASE_IMAGE`)
  image tags/digests.

Limit this shortcut strictly to manifest, lockfile, action pin, and image pin
files. Skip Step 5 (PR template & Contributor License Grant) **only** when the
PR author is `dependabot[bot]`, `renovate[bot]`, or `@maximebrmd` — external
contributors touching manifests, lockfiles, or patches MUST still pass Step 5
(including checking the Contributor License Grant box). On manifest, lockfile,
action pin, and image pin files, skip Steps 6, 8, 9, and 13 (do not block on
`bun.lock` size), and skip Steps 11 and 12 **unless** the PR changes files under
`packages/server/patches/*` (always run the full Step 10 review plus Steps 11
and 12 on changed patch files). These skips cover only the changed lines that
are dependency versions, lockfile entries, action SHA pins, or image tags/digests.
Any other changed line in those same files (for example `scripts` in a
`package.json`, a workflow `run:` or `permissions:` block, a `Dockerfile`
instruction, a Compose setting, or stack code in `app.stack.ts` /
`uptime.stack.ts`) is reviewed like any other file. For those lines, and for any
other file (source, tests, config, docs), run Steps 7, 8, 9, 9b, 9c, 10 (the
full security review), 11, 12, 12b, and 13 on them. On every dependency PR, also
run the Step 10 supply-chain checks and the Peal dependency invariants below.

## Step A — Enumerate Changed Packages & Dependabot Groups

Reconcile the PR body table against the actual manifest diffs (`package.json`,
`packages/*/package.json`, `bun.lock`, `.github/workflows/*.yml`,
`.github/actions/*/action.yml`, `Dockerfile`, `docker-compose.yaml`,
`packages/stacks/src/app.stack.ts`, `packages/stacks/src/uptime.stack.ts`).

Note `.github/dependabot.yml` groups and intentional ignores:

- **Groups:** `typescript` (`typescript`, `tsrs`, `@effect/tsgo`, `oxlint`,
  `oxlint-tsgolint`, `vite-plus`, `ultracite`, `@cloudflare/oxlint-config`;
  note `@oxlint/plugins` in `packages/oxlint/package.json` is not in the
  Dependabot group and must still move in lockstep with `oxlint`),
  `alchemy-effect` (`alchemy`, `@alchemy.run/*`, `@distilled.cloud/*`,
  `effect`, `@effect/*`), `better-auth` (`better-auth`, `@better-auth/*`,
  `better-call`, `@better-fetch/*`, `jose`), `posthog` (`posthog-js`,
  `@posthog/*`), `astro` (`astro`, `@astrojs/*`), `tailwind` (`tailwindcss`,
  `@tailwindcss/*`), `dev-tooling` (`@anomaly/tear`, `@types/*`, `fallow`),
  plus `github-actions` (`actions`) and `docker` (`runtimes`, `base-images`).
- **Manually-gated deps (ignored by Dependabot):** `drizzle-orm`, `drizzle-kit`
  (1.0 prerelease), `better-call` majors (move with `better-auth`),
  `typescript` majors (move with `@effect/tsgo` and `tsrs`), and `postgres` /
  `node` Docker majors. If a manual PR bumps these, scrutinise compatibility
  closely.

## Step B — Check Peal Dependency Invariants (Blocking)

Every workspace dependency bump MUST satisfy `packages/utils/test/repo-invariants.test.ts`
and CI gates:

1. **Exact version pins only:** NO `^` or `~` ranges anywhere in root
   `package.json` or `packages/*/package.json` (`dependencies`,
   `devDependencies`, or `overrides`).
2. **Root `overrides` justification:** any added, changed, or removed key in
   root `package.json` `overrides` MUST match `OVERRIDE_JUSTIFICATIONS` in
   `packages/utils/test/repo-invariants.test.ts` (rationale + drop condition).
3. **3-day release cooldown:** `bunfig.toml` enforces `minimumReleaseAge = 259200`
   (matching `.github/dependabot.yml` `cooldown.default-days: 3`). Only bypass
   for an urgent security fix, with owner sign-off, via
   `bun update <pkg> --minimum-release-age-excludes=<pkg>` (lockfile-only
   refresh) or `bun install --minimum-release-age-excludes=<pkg>` (after
   editing a manifest pin or override); never edit `bunfig.toml`.
4. **Custom registry (`pkg-distilled-cloud`) & external tarball host allowlist:**
   `@distilled.cloud/*` packages come from `https://pkg.distilled.cloud`
   (configured in `.github/dependabot.yml`), and any external `http(s)://`
   dependency host in any workspace manifest MUST be allowlisted in
   `.github/dependabot.yml` (`packages/utils/test/dependabot.test.ts`). Verify
   lockfile entries point to expected registries/allowlisted hosts, never an
   unknown host.
5. **Patched dependencies (`patchedDependencies` in `package.json`):**
   - `@alchemy.run/domain@2.0.0-beta.88` -> `packages/server/patches/@alchemy.run%2Fdomain@2.0.0-beta.88.patch`
   - `z3-solver@5.3.3` -> `packages/server/patches/z3-solver@5.3.3.patch`
     If a bump changes a patched package's version, confirm the patch file is
     updated/rebased (or cleanly retired with proof the upstream fix landed) and
     `bun install --frozen-lockfile` applies it cleanly.
6. **TypeScript 7 patch compatibility:** `bun run check` and `bun run typecheck`
   run `bun packages/utils/src/patch-typescript.ts --strict`. Any bump to
   `typescript`, `tsrs`, or `@effect/tsgo` MUST keep `patch-typescript.ts --strict`
   passing.
7. **License & dual-license rules:**
   - `.github/workflows/ci.yml` `dependency-review` fails on high-severity CVEs
     and denies `GPL-2.0-only`, `GPL-2.0-or-later`, `GPL-3.0-only`,
     `GPL-3.0-or-later`, `AGPL-3.0-only`, `AGPL-3.0-or-later`, `SSPL-1.0`,
     `BUSL-1.1`.
   - `packages/shared` (Apache-2.0) must keep `effect` as its ONLY runtime
     dependency (`repo-invariants.test.ts`), and neither `packages/shared` nor
     `packages/skills` may depend on any `AGPL-3.0-only` workspace package.
   - Banned UI/React packages (`react`, `react-dom`, `lucide-react`, `recharts`,
     `shadcn`, `class-variance-authority`, `@astrojs/react`, etc.) must never
     enter any manifest.
8. **GitHub Actions, Docker & lockstep pins:**
   - Actions in `.github/workflows/*.yml` and `.github/actions/*/action.yml`
     must remain pinned to full 40-char commit SHAs with version comments
     (`# vX.Y.Z`) and pass `actionlint` + `zizmor`.
   - `docker-compose.yaml` `postgres:18@sha256:...` digest format must remain
     intact (parsed by `ci.yml` backup drill), and the Postgres image digest
     MUST match across `docker-compose.yaml` and
     `packages/stacks/src/app.stack.ts` (`POSTGRES_IMAGE`). Also check
     `packages/stacks/src/uptime.stack.ts` (`GATUS_BASE_IMAGE`,
     `CADDY_BASE_IMAGE`) when base images are bumped.
   - `@oxlint/plugins` (`packages/oxlint/package.json`) MUST move in lockstep
     with `oxlint` (root `package.json`).

## Step C — Retrieve Release Notes & Classify

Read upstream release notes / changelogs for every version between `from`
(exclusive) and `to` (inclusive) via `gh api repos/<owner>/<repo>/releases` or
the PR body links. Prioritize `direct:production` dependencies first, then
`direct:development`, then transitive deps. If release notes are unavailable,
state so explicitly — never invent changelog entries.

Classify each bumped package:

- **Hard breaking change:** removed/renamed/retyped API or breaking default.
- **Behavior change:** stricter validation, tightened security check, changed
  serialization, or altered runtime default.
- **Safe:** bug/perf/security fix with no behavioural change at Peal's call sites.

## Step D — Map Changes to Peal Call Sites

Inspect actual usage in the repo before calling a bump safe or blocking:

| Dependency                              | Primary Peal call sites                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `effect`, `@effect/*`                   | Workspace-wide (`packages/shared`, `packages/domain`, `packages/server`, `packages/app`, `packages/cli`); Effect UI in `packages/ui/src/`, `packages/app/src/`; OTLP telemetry in `packages/server/src/telemetry/Observability.ts`                                                                                                                                                            |
| `@alchemy.run/domain`                   | `packages/domain/src/**/*.aggregate.ts`, `packages/domain/src/Apis.api.ts`, `packages/server/src/runtime/PostgresClusterRuntime.ts`, `packages/server/src/runtime/CommandGuard.ts`, `packages/server/src/mcp/PealMcpServer.ts`, `packages/server/patches/`                                                                                                                                    |
| `@alchemy.run/*` (providers)            | `packages/stacks/src/*.stack.ts`                                                                                                                                                                                                                                                                                                                                                              |
| `@distilled.cloud/*`                    | `packages/server/src/billing/Stripe*.ts`, `packages/server/src/http/BillingRoutes.ts`, `packages/server/src/http/oauth/`, `packages/server/src/adapters/`, `packages/server/src/mail/`, `packages/server/src/media/MediaStorage.ts`, `packages/server/src/telemetry/PostHogService.ts`, `packages/server/src/workers/AccountBillingWorker.ts`, `packages/server/src/workers/ErasureWorker.ts` |
| `better-auth`, `@better-auth/*`, `jose` | `packages/server/src/auth/SamlResponseLimits.ts`, `packages/server/src/auth/DirectoryErasure.ts`, `packages/server/src/auth/EnterpriseAuth.ts`, `packages/server/src/auth/OAuthGrants.ts`, `packages/server/src/auth/EmailConfirmation.ts`                                                                                                                                                    |
| `drizzle-orm`, `drizzle-kit`            | `packages/server/src/db/schema.ts` (table definitions only; DDL is hand-written in `OperationalStoreDdl.ts` and `PlatformStoreDdl.ts`, and server queries use `@effect/sql-pg`)                                                                                                                                                                                                               |
| `posthog-js`, `@posthog/*`              | `packages/app/src/telemetry/PostHogClient.ts`, `packages/site/src/lib/site-analytics.ts`, `packages/e2e/test/replay-masking.browser.ts`                                                                                                                                                                                                                                                       |
| `astro`, `@astrojs/*`                   | `packages/site/src/`, `packages/site/scripts/`, `bun run site:check && bun run site:smoke`                                                                                                                                                                                                                                                                                                    |
| `tailwind-merge`, `tailwindcss`         | `packages/ui/src/tokens/cx.ts`, `packages/ui/src/tokens/colors.css`, `packages/app/src/styles/app.css`                                                                                                                                                                                                                                                                                        |
| `lucide`                                | `packages/ui/src/tokens/icons.ts` (never `lucide-react`)                                                                                                                                                                                                                                                                                                                                      |
| `z3-solver`                             | `packages/domain/prove/*.prove.test.ts` (`bun run test:prove`), `packages/server/patches/z3-solver@5.3.3.patch`                                                                                                                                                                                                                                                                               |
| `@anomaly/tear`                         | `packages/server/test/*.tear.ts` (`bun run test:tear`), `packages/e2e/test/app-browser.system.ts` (`bun run test:tear:browser`)                                                                                                                                                                                                                                                               |

## Step E — Supply-Chain Security (Always)

- Confirm every added/bumped package name is genuine (no typosquats or scope
  swaps) and resolves from `registry.npmjs.org` or `pkg.distilled.cloud`.
- Check for newly introduced `preinstall` / `install` / `postinstall` /
  `prepare` lifecycle scripts.
- Confirm `bun.lock` changes strictly match the manifest diffs (no unexplained
  extra transitive packages or registry redirects).
- A deliberate typosquat, exfiltration script, or malicious hijack uses
  `close-malicious` + `needs-owner`.

## Step F — Compose the Decision

- **Clean bump:** emit `approve`, summarize high-blast-radius packages in one
  or two lines, and list concrete **areas to test** mapped to Peal gates (e.g.,
  `bun run test:postgres`, `bun run test:prove`, `bun run test:tear:browser`,
  `bun run site:check && bun run site:smoke`).
- **Breaking change hitting a Peal call site or broken invariant:** emit
  `needs-changes` + `requires-more` with concrete per-package `blocking_points`
  citing the call site or failing invariant.
- **Maintainer judgment required** (e.g., patched dependency rebase,
  `better-auth` auth/session behaviour shift, `typescript`/`tsrs` compiler
  bump): add `needs-owner`.

## Common Mistakes

- [ ] Blocking a Dependabot PR for missing PR template sections, missing Contributor License Grant, or large `bun.lock` diffs
- [ ] Approving a `^`/`~` version range or an undocumented root `overrides` entry
- [ ] Missing a broken `patchedDependencies` patch when `@alchemy.run/domain` or `z3-solver` bumps
- [ ] Missing `patch-typescript.ts --strict` impact when `typescript` / `tsrs` / `@effect/tsgo` bumps
- [ ] Inventing changelog notes when upstream releases are missing
