# Verifying

## While iterating / fixing

While diagnosing or migrating a failing package, run only the fast gates that match what changed so you get rapid feedback:

- **Core fast gates:** `bun run check` (`patch-typescript --strict`, `astro sync`, `fmt:check`, `effect-tsgo` `oxlint`, `fallow` dead-code & arch), `bun run typecheck` (`tsrs` + `vp` workspace typecheck), `bun run test:unit` (`packages/utils/test/` invariants + workspace unit suites), `bun run build` (`vp run --cache -F './packages/*' build`).
- **Targeted surface gates:**

| Touched dependency / surface                                                                                                          | Matching command(s)                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `z3-solver`, `@alchemy.run/domain`, `effect`, `packages/server/patches/*`                                                             | `bun run test:prove`                                                                                                                                                      |
| `@peal/server`, `@peal/domain`, `@anomaly/tear`, `effect`, `better-auth`                                                              | `bun run test:tear`                                                                                                                                                       |
| `@peal/app`, `@peal/ui`, `vite`, `tailwindcss`, `posthog-js`, `playwright-core`, `@anomaly/tear-browser`, `packages/server/patches/*` | `bun run test:tear:browser`                                                                                                                                               |
| `drizzle-orm`, `drizzle-kit`, `@effect/sql-pg`, `kysely`, `postgres`                                                                  | `bun run test:postgres` (when `PEAL_TEST_POSTGRES_URL` is set)                                                                                                            |
| `@peal/sdk`, `fern-api`, `@peal/domain` contract changes                                                                              | `bun run openapi:export && bun run fern:check && bun --cwd packages/sdk test`                                                                                             |
| `astro`, `@astrojs/*`, `@peal/site`                                                                                                   | `bun run --cwd packages/site build && bun run site:check && bun run site:smoke`                                                                                           |
| `docker-compose.yaml`                                                                                                                 | `BETTER_AUTH_SECRET=local-verify-compose-placeholder-secret-32chars PEAL_ENCRYPTION_KEY=local-verify-compose-placeholder-secret-32chars docker compose config --services` |
| `Dockerfile`, `docker-compose.yaml`, `packages/stacks/src/{app,uptime}.stack.ts`, `packages/stacks/docker/postgres-backup/Dockerfile` | `bun run --cwd packages/stacks test && bun test ./packages/utils/test/workflow-safeguards.test.ts` (plus `docker build .` when `Dockerfile` changes)                      |
| `.github/workflows/*`, `.github/actions/*`, `.github/dependabot.yml`                                                                  | `actionlint && zizmor --offline .github/`                                                                                                                                 |

## Final verification before finishing

Once the update looks green, run `bun run build` AND `bun run verify` (required together — `bun run verify` does NOT run `bun run build`, which builds `@peal-social/cli` `dist/bin.mjs`):

```bash
bun run build
bun run verify
```

Because editing root `package.json` or `bun.lock` is a full-sweep trigger in `packages/utils/src/verify.ts`, `bun run verify` automatically runs every covered ring (`check`, `typecheck`, `fallow-audit`, `test:unit`, `test:prove`, `fern:check`, `docs:check`, `docs:impact`, `test:tear`, `test:tear:browser` if Chromium headless shell is installed, `site:check`, `compose` if Docker is available, `postgres` if `PEAL_TEST_POSTGRES_URL` is set, and `mutate:diff`).

Also run the gates that `bun run verify` does NOT cover whenever those surfaces changed:

- **Site changes (`astro`, `@astrojs/*`, `@peal/site`):** `bun run site:smoke`
- **Workflow / Dependabot changes (`.github/workflows/*`, `.github/actions/*`, `.github/dependabot.yml`):** `actionlint && zizmor --offline .github/`

Note any skipped rings honestly in your testing report, and run `trail check` before committing or finishing the PR.

### Pre-existing failure check

Before blaming a dependency bump for a failure, verify whether it also fails on `origin/main` using a detached temporary worktree (do NOT use `git stash` — it does not restore `node_modules` and stashes are shared across all worktrees):

```bash
git worktree add --detach /tmp/peal-base-check origin/main
(cd /tmp/peal-base-check && bun install --frozen-lockfile && <failing command>)
git worktree remove /tmp/peal-base-check
```

Note confirmed pre-existing failures in the PR body rather than hiding or fixing unrelated bugs inside a dependency PR.

## When something fails

### Patch or minor batch

1. **Bisect the culprit:** Revert half of the batch (restore those exact pins in `package.json` / `packages/*/package.json`, then run `bun install`), re-run the failing gate, and keep halving until one package (or coupled pair) remains.
2. **Research and fix:** Load [research.md](research.md) for the failing package and attempt a targeted fix within the diff limits below.
3. **Retry cap:** Still failing after **2** fix attempts? Revert that package's manifest/code changes, re-run `bun install`, mark it `dropped` with the concrete error, and re-verify the rest of the batch.

### Major or lockstep group

1. Research ([research.md](research.md)), fix, and re-verify. Allow up to **3** fix attempts for the group.
2. **Never ship a partial migration or split a lockstep group:** If the group still fails after 3 attempts, revert the entire group (`package.json`, `packages/*/package.json`, `bun.lock`, `packages/server/patches/`, and code edits), mark every package in the group `dropped` (or `blocked` when an external dependency/tool is the blocker), and set `status` to `"failed"`.
3. If you uncovered a reusable incompatibility (e.g., an `@effect/tsgo` or `vite-plus` version constraint), record it with `trail note` when committing or report it clearly in the summary.

## Diff size limits

Source code changes (excluding `package.json`, `packages/*/package.json`, `bun.lock`, `packages/server/patches/`, and regenerated `packages/sdk/fern/openapi/openapi.json` / generated docs regions) must stay within:

| Group kind | Max source files          | Max changed lines         |
| ---------- | ------------------------- | ------------------------- |
| `lockfile` | 0                         | 0                         |
| `patch`    | 10                        | 200                       |
| `minor`    | 20                        | 400                       |
| `major`    | 80                        | 2000                      |
| `lockstep` | Limit of its largest bump | Limit of its largest bump |

If a package requires larger changes, revert it and mark it `dropped` with reason `needs more changes than the workflow allows` so it can be handled in a dedicated migration PR.
