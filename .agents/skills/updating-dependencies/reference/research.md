# Research

Find what changed between `from` and `to` and where `peal-social/peal` is affected. Do this for every package in a major, manual, or lockstep group (`typescript`, `alchemy-effect`, `better-auth`, `posthog`), and for any patch or minor package that fails verification.

## Sources, in order

1. **Repository learnings (`trail ask "<package> version pin"` / `.trail/learnings/`).** Run `trail ask "<package> version pin"` first (or read `.trail/learnings/` directly if `trail` is not installed) so you do not re-hit known pins or incompatibilities (such as `vite-plus` + `oxlint` + `@effect/tsgo` version locks or `pkg.distilled.cloud` Dependabot registry allowlisting). For active root overrides (such as `@posthog/*`), read `OVERRIDE_JUSTIFICATIONS` in `packages/utils/test/repo-invariants.test.ts`.
2. **Upstream reference clones (`bun run references`).** `packages/utils/src/references.ts` clones the currently installed version (`from`) of core frameworks (`effect`, `alchemy`, `distilled`, `drizzle-orm`, `better-auth`, `effect-tsgo`, `posthog-js`, `astro`, `ultracite`) at depth 1 into `.local/references/` of the main checkout (shared across worktrees). Before bumping, `.local/references/` reflects `from` — read `to` from its GitHub release tag/changelog below, or re-run `bun run references` after installing `to` to inspect the new version's source and tests. Never edit or import `.local/references/`.
3. **GitHub release notes and changelogs.** Find the upstream repository and read every release between `from` and `to` (ignore versions past `to` and unrelated prereleases):

   ```bash
   # Find upstream repository and publish timestamps (verify 3-day cooldown):
   npm view <package>@<to> repository.url homepage license engines peerDependencies
   npm view <package> time --json

   # Read GitHub releases between from and to (read-only):
   gh release list --repo <owner/repo> --limit 30
   gh release view <tag> --repo <owner/repo>

   # Or inspect a CHANGELOG.md / migration guide on the tag:
   gh api "repos/<owner/repo>/contents/CHANGELOG.md?ref=<tag>" --jq '.content' | base64 -d | head -n 200
   ```

4. **Installed package metadata and types.** Because Bun uses an isolated linker, inspect the owning workspace's `packages/<workspace>/node_modules/<package>/package.json` (e.g. `packages/server/node_modules/`, `packages/app/node_modules/`, `packages/site/node_modules/`) — as well as root `node_modules/<package>/` for root `devDependencies` — checking `exports`, `type`, `engines`, `peerDependencies`, `license`, and `.d.ts` files for every API Peal calls after installing `to` locally.

If none of these sources has usable release notes, state that plainly in the PR body. Never invent breaking changes or migration steps.

Record the URL of every release note, changelog entry, or migration guide you relied on — they go into `sources` in `update-result.json` ([output.md](output.md)) so reviewers can verify your reading.

## What to extract

For each package, check:

- **Removed, renamed, or retyped exports** that Peal calls.
- **Changed defaults and runtime behaviour**, including Effect v4 service/layer/schema semantics or Better Auth / Drizzle SQL query changes.
- **Runtime and compiler requirements:** Bun (`1.4.5` in `.bun-version`), Node (`>=26.13.0`), ESM (`"type": "module"` across Peal workspaces), and TypeScript 7 (`tsrs` + `@effect/tsgo` compatibility).
- **Lockstep compatibility:** For the `typescript` group, check `@effect/tsgo`'s supported versions for `typescript`, `tsrs`, `oxlint`, and `oxlint-tsgolint` — and keep `@oxlint/plugins` in `packages/oxlint/package.json` aligned with `oxlint` / `vite-plus` — before bumping (otherwise `bun packages/utils/src/patch-typescript.ts --strict` fails).
- **Patch overlap (`patchedDependencies`):** When bumping `@alchemy.run/domain` or `z3-solver`, read `packages/server/patches/@alchemy.run%2Fdomain@*.patch` and `packages/server/patches/z3-solver@*.patch` to see whether the upstream release already includes the fix or requires rebasing the patch.
- **License and banned-package rules:** Confirm the new version and its new transitive deps do not introduce denied licenses (`GPL-2.0-*`, `GPL-3.0-*`, `AGPL-3.0-*`, `SSPL-1.0`, `BUSL-1.1` in `.github/workflows/ci.yml` `dependency-review`), `AGPL-3.0-only` dependencies inside `Apache-2.0` packages (`packages/shared`, `packages/skills`), or banned React/retired UI packages (`packages/utils/test/repo-invariants.test.ts`).
- **Docker pruning impact:** Check `Dockerfile` if bumping `@distilled.cloud/gcp` (keeps only `youtube_v3.ts` and `googleads_v26.ts`), `z3-solver`, `oxc-parser`, `rolldown`, or `@peal/server` production dependencies.
- **Official codemods or migration tools.**

## Find affected call sites

Search tracked files across root configs and all 14 `packages/*` workspaces (avoiding `node_modules/`):

```bash
# Find every workspace declaring the package:
grep -rn '"<package>"' package.json packages/*/package.json

# Find every ESM, dynamic, or CSS import across tracked files:
git grep -nE "(from|import|import\(|@import|@plugin) *['\"]<package>(/[^'\"]*)?['\"]"
```

Then search for each affected symbol inside those files and record every call site that needs edits. That list drives Step 3 ([applying.md](applying.md)) and the PR body ([output.md](output.md)).

## Blocked vs. failed

- **`blocked`:** The update cannot work until something outside this repo changes — for example:
  - `@effect/tsgo` has not published a patch build for the target `typescript`, `tsrs`, `oxlint`, or `oxlint-tsgolint` version yet.
  - `better-auth` does not yet support the target `better-call` major.
  - A target version requires a newer Bun or Node runtime than `.bun-version` / `engines` or fails Peal's 3-day cooldown (`minimumReleaseAge = 259200`).
  - A new transitive dependency introduces a license denied by `dependency-review`.
    Record the exact external blocker so future runs skip the package until a newer release lands.
- **`failed` / `dropped`:** The update should work in Peal's environment, but verification still failed after the retry budget in [verifying.md](verifying.md).
