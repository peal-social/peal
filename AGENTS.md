# Peal

Peal is an open-source social media scheduling platform ([peal.social](https://peal.social)),
licensed under Apache-2.0 ([`LICENSE.md`](LICENSE.md), root `NOTICE`: Copyright 2026 Peal).
Standalone packages (`peal-contract`, `peal-skills` folders) carry their own `LICENSE` and `NOTICE`.
The only exception is `peal-n8n`, which is MIT as n8n requires. Every `package.json` declares its
SPDX license, repository folder, homepage and issues URL. Never reintroduce the old placeholder
name "acme" (the only `acme` allowed is Caddy's ACME protocol in `peal-stacks-uptime`).

Work from the repository root unless a command names another directory.

## Core stack: Effect, Alchemy and distilled

Peal's backend, domain models, AI processes, contract, CLI, MCP server and infrastructure are built
on **Effect 4**, **Alchemy** (`alchemy`, `@alchemy.run/*`) and **distilled**
(`@distilled.cloud/*`):

- **Effect first:** Use Effect 4 (`effect`, `@effect/*`) and its services for clock, randomness,
  config, HTTP (`HttpClient`), files (`FileSystem`), processes (`ChildProcess`), validation
  (`Schema`) and Postgres (`@effect/sql-pg` / Drizzle). Do not import libraries with Effect-native
  replacements (`pg`, `zod`, `axios`/`fetch`, `node:fs`, `node:child_process`, cloud vendor SDKs).
  `oxlint.effect.config.ts` enforces this across all `alchemyPackages` (`oxfmt.config.ts`).
- **Alchemy first:** Domain models run on `@alchemy.run/domain` (Effect Cluster), AI processes on
  `@alchemy.run/ai`, and all infrastructure is declared with `alchemy` and `@alchemy.run/*` under
  `packages/peal-stacks/`.
- **distilled (`@distilled.cloud/*`):** Use distilled SDKs for external APIs at runtime (Stripe,
  S3/R2, Resend, PostHog, social platforms, etc.). In `peal-stacks/*`, use `@alchemy.run/*`
  whenever Alchemy wraps the provider, and call `@distilled.cloud/*` only for providers without an
  `@alchemy.run/*` package (Resend, PostHog, Scaleway today) — enforced by `oxlint.effect.config.ts`.
- **Read the sources, not memory:** Effect 4, `@effect/tsgo`, Alchemy, distilled, Drizzle 1.0,
  Better Auth, ui-sdk, Tiptap, Blume and Astro move faster than training data.
  - **Vendored repositories (`.repos/`):** `.repos/effect`, `.repos/alchemy` and `.repos/distilled` are
    vendored via `git subtree` at the pinned release tags from `package.json`. Use them as
    **read-only reference material** — prefer examples and patterns from the vendored source over
    guesses or web search. Never edit files under `.repos/` unless explicitly asked, and never import
    from `.repos/` (always import from normal package dependencies).
    - **Effect:** Read `.repos/effect/LLMS.md` before writing Effect code, and inspect
      `.repos/effect/ai-docs/` and `.repos/effect/packages/` for idiomatic usage and tests.
    - **Alchemy:** Inspect `.repos/alchemy/` (`AGENTS.md`, `website/src/content/docs/`, skills,
      `CHANGELOG.md`, `packages/`).
    - **distilled:** Inspect `.repos/distilled/` (`AGENTS.md`, `CHANGELOG.md`, `packages/`).
    - Update subtrees when bumping pinned versions with `bun run subtrees` (runs
      `git subtree pull --prefix=.repos/<name> <repo-url> <tag> --squash`; automated for Dependabot
      branches by `.github/workflows/subtrees.yml`).
  - **Other frameworks:** Run `bun run references` to clone remaining installed dependency sources
    into `.local/references/<name>` (Next.js docs live in
    `packages/peal-web/node_modules/next/dist/docs`).
- **Version alignment:** Pin every dependency to an exact version and commit `bun.lock`.
  `alchemy`, `@alchemy.run/*`, `@distilled.cloud/*` and `effect`/`@effect/*` (except `@effect/tsgo`)
  move together in Dependabot's `alchemy-effect` group. A distilled package may temporarily pin an
  open PR preview URL (`https://pkg.distilled.cloud/<pkg>/pr:<n>:<sha>`) when needed; move it back
  to a release once merged. `typescript`, `oxlint`, `oxlint-tsgolint` and `@effect/tsgo` move
  together.
- **Contributing upstream (`distilled` & `alchemy`):** Never open an upstream PR or issue from a
  scratch/`/tmp` clone inside a Peal feature thread. Work from a dedicated `distilled` or `alchemy`
  checkout off `origin/main` (so the upstream repo's own `AGENTS.md` and `.agents/skills/*` load
  automatically), read `CONTRIBUTING.md`, `AGENTS.md` and the matching skill in full before editing,
  open a PR **or** an issue (never both), back `distilled` patches with a real failing call and
  response (keep a workaround in `packages/peal-server/src/Platforms/` until verified rather than
  opening speculative draft PRs for preview URLs), run the target repo's full CI checks
  (`tsrs -b --noCheck false`, lint, Latin-1 check, no per-patch tests on `distilled`), and pass PR
  bodies via `--body-file`.

## Workspace & guides

Read the relevant package/context `AGENTS.md` before changing its code or tests:

| Area                                     | Guide                                                                                                                                                                                                                                                              | Purpose                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain models (`packages/peal-domain/*`) | [`packages/peal-domain/README.md`](packages/peal-domain/README.md)                                                                                                                                                                                                 | 16 `@alchemy.run/domain` models + `peal-domain-shared` (`ads`, `blogs`, `media`, `notifications` have own `AGENTS.md`)                                    |
| Server                                   | [`packages/peal-server/AGENTS.md`](packages/peal-server/AGENTS.md)                                                                                                                                                                                                 | Hosts all models on Effect Cluster, Drizzle stores, ports, Better Auth, HTTP/MCP/staff (`src/{Access,Billing,Docker,Media,Platforms,Webhooks}/AGENTS.md`) |
| Public API & SDK                         | [`packages/peal-contract/AGENTS.md`](packages/peal-contract/AGENTS.md), [`packages/peal-sdk/AGENTS.md`](packages/peal-sdk/AGENTS.md)                                                                                                                               | Effect `HttpApi` + OpenAPI (`out/openapi.json`), generated `@peal-social/sdk`, plain value modules (`rate-card`, `data-processing`, `platform`)           |
| AI, MCP, CLI                             | [`packages/peal-ai/AGENTS.md`](packages/peal-ai/AGENTS.md), [`packages/peal-mcp/AGENTS.md`](packages/peal-mcp/AGENTS.md), [`packages/peal-cli/AGENTS.md`](packages/peal-cli/AGENTS.md)                                                                             | `@alchemy.run/ai` processes, `/mcp` tools, `peal` CLI                                                                                                     |
| Web & UI                                 | [`packages/peal-web/AGENTS.md`](packages/peal-web/AGENTS.md), [`packages/peal-ui/AGENTS.md`](packages/peal-ui/AGENTS.md)                                                                                                                                           | Next.js App Router app (`@effect/atom-react`, next-intl, Tiptap) and shadcn/ui + ui-sdk design system                                                     |
| Emails, Site, Docs, Blog                 | [`packages/peal-emails/AGENTS.md`](packages/peal-emails/AGENTS.md), [`packages/peal-site/AGENTS.md`](packages/peal-site/AGENTS.md), [`packages/peal-docs/AGENTS.md`](packages/peal-docs/AGENTS.md), [`packages/peal-blog/AGENTS.md`](packages/peal-blog/AGENTS.md) | React Email templates, Astro marketing site, Blume docs, EmDash blog (Peal-only, not self-hosted)                                                         |
| n8n & Skills                             | [`packages/peal-n8n/AGENTS.md`](packages/peal-n8n/AGENTS.md), [`packages/peal-skills/AGENTS.md`](packages/peal-skills/AGENTS.md)                                                                                                                                   | n8n community nodes (MIT) + Docker e2e (`peal-n8n-e2e`), Agent Skills                                                                                     |
| E2E & Load                               | [`packages/peal-e2e/AGENTS.md`](packages/peal-e2e/AGENTS.md), [`packages/peal-load/AGENTS.md`](packages/peal-load/AGENTS.md)                                                                                                                                       | Browser e2e (`@e2e-dev/web`); `peal-load` is **parked** (`tag:parked`, excluded from root scripts/CI)                                                     |
| Docker & Stacks                          | [`packages/peal-docker/AGENTS.md`](packages/peal-docker/AGENTS.md), [`packages/peal-stacks/AGENTS.md`](packages/peal-stacks/AGENTS.md)                                                                                                                             | All Dockerfiles and Alchemy IaC stacks (`account`, `app`, `cli-image`, `dev`, `environment`, `github`, `providers`, `servers`, `telemetry`, `uptime`)     |

## Work and verify

- Use Bun from [`.bun-version`](.bun-version) and Node from
  [`.github/actions/setup/action.yml`](.github/actions/setup/action.yml). Install with
  `bun install --frozen-lockfile`.
- For code changes, run `bun run check`, `bun run typecheck`, `bun run test` and `bun run build`.
  Use `bun run fix` for safe autofixes/formatting; never add inline lint suppressions (use config
  overrides with a reason when truly required).
- **Two lint regimes:** `alchemyPackages` (`oxfmt.config.ts`) use `oxlint.effect.config.ts` and
  `oxfmt.effect.config.ts` (`scripts/lint-effect.ts`); other packages use Ultracite's oxlint/oxfmt
  presets. `bun run check` runs `typegen`, per-project `check`, Ultracite, `lint-effect.ts` and
  Knip (`knip --files --dependencies` — delete unused files/deps rather than ignoring them).
- **Effect language service (`@effect/tsgo`):** `scripts/patch-typescript.ts` patches TypeScript,
  Oxlint and tsgolint (`prepare`, `typecheck`, `check`). Plugin options live in
  `tsconfig.base.json`; add newly used unstable/experimental Effect modules to
  `allowedUnstableApis` / `allowedExperimentalApis` there.
- **Git hooks (`hk`):** [`hk.pkl`](hk.pkl) installs `pre-commit` (formats & lints staged files)
  and `pre-push` (runs CI's diff-selected format, lint, typecheck, and unit tests in < 9s)
  automatically on `bun install` when `hk` is installed.
- **Tests:** Run under `bun test --parallel --isolate --randomize` (`bunfig.toml`, keeping `vitest`
  imports; no `Bun.*` in code under test). Server store/billing suites need Docker (they start
  their own Postgres and stripe-mock, or use `PEAL_TEST_DATABASE_URL`, never `DATABASE_URL`). Slow
  proofs (`*.prove.test.ts` behind `PEAL_PROVE_SLOW=1`) run nightly. Run
  `bun nx run peal-e2e:e2e` when changing pages they visit.
  - Inside `it.effect`, assert with `assert` from `@effect/vitest`; in plain `it`, use `expect`.
  - `layer(...)` builds layers once per block (`Layer.fresh` only rebuilds the outer layer); put
    differently configured layers in their own `layer(...)` block.
  - Keep no mutable module state across tests (`--randomize` flushes out order leaks).
  - **No change detectors:** Log every test failure you fix in
    [`.github/test-failure-log.md`](.github/test-failure-log.md) (`caught-regression`, `test-bug`,
    or `change-detector`). Never write tests that assert literal Tailwind/CSS utility strings
    disconnected from `DESIGN.md`, engine-dependent `Intl`/ICU punctuation, static re-export
    identity, or brittle full-DOM snapshots. Never delete tests for authorization, privacy,
    migrations, or concurrency.
- **Conventions:**
  - Parse unknown data with Effect `Schema`, never type assertions or ad-hoc `typeof` checks.
  - Name non-class schemas `XSchema` with `export type X = typeof XSchema.Type`; use `Schema.Class`
    for entities/value objects. Give each error class its own file named after the class.
  - Write `x.pipe(Effect.map(f))` (not `Effect.map(x, f)`) in Ultracite packages.
  - Contract changes must regenerate the SDK in the same change: `bun nx run peal-sdk:generate`
    (runs `peal-contract:generate` first; CI fails if `openapi.sha256` drifts).
  - Nx target defaults live in [`nx.json`](nx.json); keep `test` targets uncached. If a test reads
    files across packages without importing them, add a rule to `scripts/ci-plan.ts` +
    `scripts/ci-plan.test.ts`.

## Local development & self-hosting

- **Local dev:** `bun nx run peal-server:dev` runs in memory (no external services required unless
  `SMTP_URL`/`RESEND_API_KEY` or `OTEL_EXPORTER_OTLP_ENDPOINT` is set). For local Postgres,
  SeaweedFS (S3), Mailpit and stripe-mock, run `bun nx run peal-stacks-dev:up` / `:down` (ports in
  [`.github/CONTRIBUTING.md`](.github/CONTRIBUTING.md)).
- **Self-hosting:** Every outside service sits behind a port with a self-hostable default;
  self-hosters deploy `packages/peal-stacks/app` with `PEAL_STAGE_KIND=self-host` (Api, runners,
  Postgres, telemetry, web app, Caddy TLS). Route `/api/*` and `/.well-known/oauth-*` to the server
  (or let `peal-web` forward them).
- **Environment variables:** Document every setting any package reads (stacks and web included;
  `peal-blog` is the sole exception) in the docs' environment variables page in **English and
  French** in the same change. Any setting read by server runners must also be added to
  `packages/peal-server/src/Docker/RunnerSettings.ts`.

## Design & writing

- Read [`DESIGN.md`](DESIGN.md) before changing any screen in `peal-web`, `peal-site` or
  `peal-docs`. Peal is **light-only**: no dark mode, no `dark:` classes.
- Read [`packages/peal-docs/WRITING.md`](packages/peal-docs/WRITING.md) for voice, layout and code
  samples across docs, site and UI copy.

## Environments & infrastructure

Environments: `dev` (local), `sandbox` (pre-production), `production`. See
[`packages/peal-stacks/AGENTS.md`](packages/peal-stacks/AGENTS.md) and each stack's guide.

- Change servers **only through stack code**, with a `plan` before every `deploy`. SSH is read-only.
- **Observability (`peal-obs`):** Follow [`.agents/skills/peal-obs/SKILL.md`](.agents/skills/peal-obs/SKILL.md)
  (also linked at `.claude/skills/peal-obs`) whenever touching telemetry, HTTP routes/probes, crons,
  domain/platform/AI metrics, Axiom monitors/dashboards, PostHog EU source maps, or live deploys.
- Secrets live in Alchemy's encrypted state (backed up in Proton Pass) or enter deploys from Proton
  Pass via Varlock. Never print secrets, write them to files, or send them to GitHub/other systems.
- Resizing a server or adding any paid resource requires explicit owner approval.

## Public repository & maintaining guides

- Everything committed is public: synthetic data only in tests/fixtures; no secrets, tokens or
  customer content in code, logs or artifacts.
- Synthetic credentials must include `synthetic` (e.g. `sk_test_synthetic_…`) or target
  `127.0.0.1`/`localhost` so GitHub push protection passes.
- Never name a competitor or another product in this field anywhere (code, comments, docs, commits,
  PRs, issues).
- `.trail/learnings/` is committed and public: save only when asked, following these rules.
- Keep this root `AGENTS.md` short (read in every session). Put package/context rules in their own
  `AGENTS.md`, and keep a sibling `CLAUDE.md` containing `@AGENTS.md` beside every `AGENTS.md`.
