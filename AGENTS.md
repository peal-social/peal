# Peal

Open-source social media scheduling platform ([peal.social](https://peal.social)), Apache-2.0 (`peal-n8n` is MIT). Work from the repository root unless a command names another directory.

## Stack & reference sources

Backend, domain models (`@alchemy.run/domain`), AI (`@alchemy.run/ai`), contract, CLI, MCP, web (`effect/ui` + Vite 8 + Node `src/server.ts`), and infrastructure (`packages/peal-stacks/*`) run on **Effect 4**, **Alchemy**, and **distilled** (`@distilled.cloud/*`). Most import, lint, manifest, boundary, light-only, i18n, and token rules are enforced mechanically by `oxlint`, `oxlint.effect.config.ts`, `knip`, and `scripts/repo-invariants.test.ts`.

- **Read vendored sources before guessing:** `.repos/effect` (start with `.repos/effect/LLMS.md`), `.repos/alchemy`, and `.repos/distilled` are read-only subtrees at the pinned release tags. Never edit `.repos/`. Update them with `bun run subtrees` when bumping pinned versions. Run `bun run references` for other dependencies.
- **Temporary PR preview URLs:** If a `@distilled.cloud/*` package pins a PR preview URL, return it to an npm release once merged.
- **Upstream contributions (`distilled` / `alchemy`):** Never open an upstream PR or issue from `/tmp` inside a Peal thread. Use a dedicated checkout off `origin/main`, read its `CONTRIBUTING.md`, `AGENTS.md`, and skills first, open a PR **or** an issue (never both), back `distilled` patches with a real failing call and response (keep a local workaround in `packages/peal-server/src/Platforms/` until verified), run full target CI checks, and pass PR bodies via `--body-file`.

## Verify & test

- Run `bun run check`, `bun run typecheck`, `bun run test`, and `bun run build` (`bun run fix` for safe autofixes). Never add inline lint suppressions; use config overrides with a reason when truly required.
- Add newly used unstable/experimental Effect modules to `allowedUnstableApis` / `allowedExperimentalApis` in `tsconfig.base.json`.
- Server store/billing suites need Docker (or `PEAL_TEST_DATABASE_URL`, never `DATABASE_URL`). Run `bun nx run peal-e2e:e2e` when changing pages they visit.
- Keep no mutable module state across tests (`--randomize`). Put differently configured `layer(...)` blocks in separate `layer(...)` scopes.
- **No change-detector tests:** Log fixed test failures in `.github/test-failure-log.md`. Avoid asserting literal Tailwind utility strings disconnected from `packages/peal-ui/src/lib/design-tokens.ts`, engine-dependent `Intl`/ICU strings, static re-export identity, or full-DOM snapshots. Never delete authorization, privacy, migration, or concurrency tests.
- Contract changes must regenerate the SDK in the same change (`bun nx run peal-sdk:generate`). Register cross-package test file reads in `scripts/ci-plan.ts`.

## Self-hosting, docs & design

- Every external service sits behind a port with a self-hostable default (`PEAL_STAGE_KIND=self-host`).
- Document every env var any package reads (except `peal-blog`) in EN & FR `environment-variables.mdx` in the same change.
- Read [`DESIGN.md`](DESIGN.md) before changing screens in `peal-web`, `peal-site`, or `peal-docs`; read [`packages/peal-docs/WRITING.md`](packages/peal-docs/WRITING.md) for docs/site/UI voice.

## Infrastructure & public repository rules

- Mutate servers **only through stack code**, always `plan` before `deploy`. SSH is read-only. Resizing a server or adding any paid resource requires explicit owner approval.
- Follow [`.agents/skills/peal-obs/SKILL.md`](.agents/skills/peal-obs/SKILL.md) when touching telemetry, probes, crons, Axiom monitors/dashboards, or live deploys.
- Never print secrets, write them to files, or send them to GitHub/other systems. Synthetic credentials must contain `synthetic` or target `127.0.0.1`/`localhost`.
- Everything committed is public: synthetic data only; **never name a competitor or another product in this field anywhere** (code, comments, docs, commits, PRs, issues). Save `.trail/learnings/` only when asked.
- Package-specific judgment rules live in each package's `AGENTS.md` (with a sibling `CLAUDE.md` containing `@AGENTS.md`).
