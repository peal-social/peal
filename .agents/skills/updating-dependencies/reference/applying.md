# Applying

## Manifests and `bun.lock`

1. **Exact version pins only:** Update every workspace manifest (`package.json` and all 14 `packages/*/package.json`) that declares a package in the group to its exact target version (no `^` or `~`). Keep formatting and key order intact. Keep every workspace declaring the same package on the same exact version unless there is a documented reason in `.trail/learnings/`.
2. **Lockfile-only updates:** When only refreshing transitive versions inside existing upstream ranges (no direct manifest change), run `bun update <transitive-pkg>` and verify `git diff package.json packages/*/package.json` is empty.
3. **Refresh `bun.lock`:** After manifest edits, run `bun install` once from the repository root.
   - `package.json`'s `prepare` script automatically runs `bun packages/utils/src/patch-typescript.ts` (non-strict warning on install; strict error in `check`/`typecheck`).
   - Do not run `bun update` without explicit targets — it can bump unrelated packages outside your group.

## Cooldown hygiene

`bunfig.toml` enforces `minimumReleaseAge = 259200` (3 days), matching `.github/dependabot.yml` (`cooldown: default-days: 3`, enforced by `.github/zizmor.yml`).

- If `bun install` refuses a target or newly pulled transitive dependency because it is younger than 3 days:
  1. Inspect publish timestamps: `npm view <pkg> time --json`.
  2. For a routine update where a target package is too new, mark it `blocked` (`younger than 3-day cooldown`) and wait until it ages past 72 hours.
  3. For a newly pulled transitive dependency that is too new, check whether an older in-range version exists; never edit `bunfig.toml` or add an undocumented root `overrides` entry just to rush an update.
  4. **Only exception:** An urgent security fix, with owner sign-off: `bun update <pkg> --minimum-release-age-excludes=<pkg>` for a lockfile-only refresh, or `bun install --minimum-release-age-excludes=<pkg>` after editing a manifest pin or override (follow `.agents/skills/diagnosing-dependabot-alerts/SKILL.md`; never edit `bunfig.toml`).

## Lockstep groups, patches, overrides, and registries

- **`typescript` lockstep group:** Move `typescript`, `tsrs`, `@effect/tsgo`, `oxlint`, `oxlint-tsgolint`, `vite-plus`, `ultracite`, and `@cloudflare/oxlint-config` together — and also move `@oxlint/plugins` in `packages/oxlint/package.json` in lockstep with `oxlint` / `vite-plus` (Dependabot's `typescript` group does not include it). Then run:
  ```bash
  bun packages/utils/src/patch-typescript.ts --strict
  ```
  If patching fails because `@effect/tsgo` does not support the combination, adjust to the highest mutually supported exact versions or mark the group `blocked`.
- **`patchedDependencies` (`@alchemy.run/domain`, `z3-solver`):** Root `package.json` pins exact patch keys under `patchedDependencies` pointing to `packages/server/patches/`. Whenever bumping `@alchemy.run/domain` or `z3-solver`:
  1. Check whether the upstream release already includes Peal's patch.
  2. If upstream absorbed the fix, remove the `.patch` file and its `patchedDependencies` entry, then run `bun install`.
  3. If the patch is still needed, run `bun patch <pkg>@<new-version>`, reapply the change in the directory path Bun prints, then run `bun patch --commit --patches-dir=packages/server/patches '<printed folder>'` (this also writes the new `patchedDependencies` key in root `package.json`), and delete the old `.patch` file and old `patchedDependencies` key.
- **Root `overrides` (`posthog` and any temporary security override):** When updating `posthog-js`, check whether root `package.json` `overrides` (`@posthog/browser-common`, `@posthog/core`, `@posthog/types`) need matching exact versions or can be dropped under their `dropCondition` in `OVERRIDE_JUSTIFICATIONS` (`packages/utils/test/repo-invariants.test.ts`). Never add or keep an undocumented or range-based override.
- **Dual registries (`npmjs` + `pkg-distilled-cloud`):** `@distilled.cloud/*` packages may resolve from `https://registry.npmjs.org` or pinned preview tarballs on `https://pkg.distilled.cloud`. If any workspace manifest pins a URL from a new external host, declare that registry in `.github/dependabot.yml` (keeping `npmjs` with `replaces-base: true`), or `packages/utils/test/dependabot.test.ts` fails.
- **Sync local references:** After updating any framework tracked by `packages/utils/src/references.ts` (`effect`, `alchemy`, `distilled`, `drizzle-orm`, `better-auth`, `effect-tsgo`, `posthog-js`, `astro`, `ultracite`), run `bun run references` so `.local/references/` matches the installed version.

## GitHub Actions and Docker updates

- **GitHub Actions:** Keep every `uses:` pinned to a full 40-char commit SHA with a `# vX.Y.Z` tag comment, respecting the 3-day cooldown in `.github/dependabot.yml` (enforced by `.github/zizmor.yml`). Verify with `actionlint` and `zizmor --offline .github/`.
- **Docker base images:**
  - Keep `oven/bun` digests identical across the `manifests` and `runner` stages in `Dockerfile`, and check and flag if `Dockerfile`'s `oven/bun` version diverges from `.bun-version` or root `package.json` `engines` & `packageManager`.
  - `.github/dependabot.yml` tracks only root `Dockerfile` under `package-ecosystem: docker`; Compose and stack images are bumped by hand. Keep both `postgres:18@sha256:...` digests in sync across `docker-compose.yaml` and `packages/stacks/src/app.stack.ts` (`POSTGRES_IMAGE`, alongside `CLOUDFLARED_IMAGE`), maintain `packages/stacks/src/uptime.stack.ts` (`GATUS_BASE_IMAGE`, `CADDY_BASE_IMAGE`) by hand as well, and keep `packages/stacks/docker/postgres-backup/Dockerfile` parameterized by build args.

## Code changes, contracts, and docs

1. **Codemod first.** If the library ships an official codemod, run it scoped strictly to the affected `packages/<dir>` directories, inspect the diff, and revert unrelated edits.
2. **Targeted edits.** Fix each call site from your research list ([research.md](research.md)). Follow `.agents/traits/` for Effect and Effect UI code. Never add inline lint suppressions (`oxlint-disable`, `@ts-ignore`, `@ts-expect-error`, `as any`). Do not add migration commentary in source files — put that in the PR body.
3. **Peer dependencies.** When a bumped package is also exact-pinned under `peerDependencies` (today `tailwindcss` in `packages/ui/package.json`), move that pin to the same version in every bump, including patch and minor. `bun install` does not warn when they differ. Change any other peer range only in a major upgrade that requires it.
4. **Tests.** Never delete, skip, or weaken tests (especially authorization, privacy, migration, or concurrency tests) to make a bump pass. Edit a test only when the dependency intentionally changed behaviour that the test asserts on, and explain every such edit in the PR body.
5. **OpenAPI / Fern SDK contracts.** If updating `@peal/domain`, `@alchemy.run/domain`, `effect`, or `packages/sdk` changes generated OpenAPI output, run `bun run openapi:export` and verify `bun run fern:check && bun --cwd packages/sdk test`.
6. **Documentation.** If behaviour, defaults, environment variables, or documented versions changed, run `bun run docs:generate` and `bun run docs:impact` (follow `.agents/skills/peal-docs/SKILL.md`).
7. **Release versioning.** Do not manually bump `version` in `packages/cli/package.json` or `packages/skills/package.json`, and do not create extra release-note files — `@peal-social/cli` and `@peal-social/skills` are synced and published from `v*` git tags by `.github/workflows/release.yml`.
