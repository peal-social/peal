# Remediation Strategies

Detailed tracing recipe, exposure classification, semver reachable-vs-pinnable analysis, per-tier commands, and non-Bun alert procedures for `peal-social/peal`. Package manager is Bun (`bun@1.4.5` in `.bun-version`) with text lockfile `bun.lock` and a 3-day install cooldown (`minimumReleaseAge = 259200` in `bunfig.toml`).

## Tracing the dependency chain

Goal: surface every advisory in `bun.lock` (including Bun transitives that GitHub Dependabot does not see because Dependabot reads `package.json` manifests, not `bun.lock`), verify the alert's `manifest_path` still exists in the repo, and trace from the vulnerable package up to root `package.json` or the exact owning workspace(s) under `packages/{shared,skills,domain,server,ui,app,cli,emails,site,stacks,e2e,sdk,oxlint,utils}`.

```bash
# 0. Audit bun.lock directly (catches Bun transitives like ws, jose, tldts):
bun audit

# 1. Trace every workspace and transitive chain pulling the package:
bun why <pkg>

# 2. List every installed copy/version in node_modules:
bun pm ls --all | grep -E "(^|[^a-zA-Z0-9_-])<pkg>@"

# 3. Inspect exact resolved entries and ranges in text bun.lock:
grep -n '"<pkg>' bun.lock
grep -n "<pkg>@" bun.lock

# 4. Find which workspace manifests declare the package or its nearest ancestor:
grep -rn '"<ancestor-or-pkg>"' package.json packages/*/package.json
```

In `bun.lock` (JSONC format, `lockfileVersion: 2`), `"workspaces"` holds every workspace manifest's exact pins, and `"packages"` maps each resolution key to `["<name>@<version>", "<registry-or-empty>", { "dependencies": { ... }, "peerDependencies": { ... } }, "<integrity>"]`.

### Classifying Peal's shipping surfaces

Once you know the owning workspace(s) and field (`dependencies` vs. `devDependencies`), classify the real exposure:

```bash
bun -e '
  import { readFileSync } from "node:fs";
  const dir = process.argv[1];
  const dep = process.argv[2];
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, "utf-8"));
  console.log({
    name: pkg.name,
    private: !!pkg.private,
    license: pkg.license,
    dependencies: pkg.dependencies?.[dep] ?? null,
    devDependencies: pkg.devDependencies?.[dep] ?? null,
  });
' packages/<pkg-dir> <ancestor-or-pkg>

# Check whether the ancestor is imported in runtime source vs. tests/scripts:
grep -rn "<ancestor-or-pkg>" packages/<pkg-dir>/src | head
```

Map each owning workspace to its actual distribution surface:

| Surface                       | Packages / Artifacts                                                                                                                 | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Published npm (bundled)**   | `@peal-social/cli` (`packages/cli`, `AGPL-3.0-only`)                                                                                 | Published via `.github/workflows/release.yml`. Has no runtime `dependencies`; `bun build` bundles `devDependencies` into `dist/bin.mjs` and `dist/index.mjs`, so vulnerabilities in bundled `devDependencies` ship inside the tarball. Fixes reach users only when a new `v*` release is published and users upgrade.                                                                                                                                                                                          |
| **Published npm (static)**    | `@peal-social/skills` (`packages/skills`, `Apache-2.0`)                                                                              | Zero dependencies; ships static skill/plugin files only.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Docker container**          | `ghcr.io/peal-social/peal` (`Dockerfile`, `.github/workflows/app-images.yml`)                                                        | Installs `@peal/server` production deps with `--frozen-lockfile --production --omit=peer` + `@peal/app` static bundle (`packages/app/dist`, built from `packages/{app,ui,domain,shared}`). Explicitly deletes `z3-solver`, `oxc-parser`, `rolldown`, and unused `@distilled.cloud/gcp` services (keeping only `youtube_v3.ts` and `googleads_v26.ts`). Scanned by Trivy (`CRITICAL,HIGH`, `--ignore-unfixed`) on `main` and `v*` tags. Fixes reach self-hosters when a new GHCR image is published and pulled. |
| **External Fern SDKs**        | `peal-social/peal-typescript-sdk` (`@peal-social/sdk`), `peal-social/peal-python-sdk` (`peal-social`)                                | Regenerated via the `Generate Fern SDKs` workflow (`.github/workflows/fern-sdks.yml`, which runs `npx --yes fern-api@5.258.0 generate --group typescript` / `--group python` against `packages/sdk/fern/generators.yml`). Vulnerabilities inside generated SDK runtime deps are fixed in `packages/sdk/fern/generators.yml` or the external repo, not in this repo's `bun.lock` or root `overrides`.                                                                                                           |
| **Private / dev & test only** | Root `devDependencies`, `@peal/e2e`, `@peal/utils`, `@peal/oxlint`, `@peal/stacks`, `@peal/site` build tooling, test/proof harnesses | Does not ship to npm or the production server container (`@peal/site` deploys separately as a static/Cloudflare site).                                                                                                                                                                                                                                                                                                                                                                                         |

## Semver: reachable vs. pinnable

Because Peal exact-pins direct dependencies (no `^` or `~`), a direct dependency alert is always fixed by bumping the exact pin (Tier 1b). For **transitive** alerts, upstream packages still declare semver ranges on their own dependencies, so a patched version can be **reachable** without being **pinnable**:

```bash
# Inspect what range each parent version declares for the vulnerable child:
npm view <parent>@<version> dependencies.<child>

# Inspect candidate child versions and their own transitive dependencies:
npm view <child>@<candidateVersion> version dependencies.<grandchild>

# Check release timestamps against Peal's 3-day cooldown (259200s):
npm view <pkg> time --json
```

- **Reachable only (Tier 1a `bun.lock` refresh):** The parent's declared range covers both vulnerable and patched versions (e.g., `^7.0.0` where `7.0.x` is vulnerable and `7.1.x` is patched). Because `Dockerfile` installs with `--frozen-lockfile` and `@peal-social/cli` bundles dependencies at build time, a Tier 1a `bun.lock` refresh DOES fix what ships in Peal's container and CLI build (on the next release/image), though it does not tighten the upstream parent's manifest range.
- **Pinnable (Tier 1b direct-dep bump):** Bumping the direct dependency moves to a parent version whose lowest allowed transitive version is already patched. That guarantees the fix even if `bun.lock` is regenerated later.

Always state whether the fix is **reachable only** or **pinnable**. Prefer **Tier 1a** when a patched version is reachable in-range, satisfies the 3-day cooldown, and passes tests; use **Tier 1b** when no patched version is in-range (pinnable bump needed), when the direct dependency is vulnerable, or when the parent bump is already due.

## Tier 1a — In-range transitive refresh (`bun.lock` only)

Use when a patched transitive version is **reachable** within existing upstream ranges, satisfies the 3-day cooldown (`bunfig.toml`), and passes tests. No `package.json` edit is needed.

```bash
# Re-resolve only the affected transitive package inside existing ranges:
bun update <transitive-pkg>
```

Check `git diff package.json packages/*/package.json` immediately — confirm **zero** manifest edits occurred (and no `^`/`~` crept in) and `git diff bun.lock` touches only the vulnerable package's dependency neighborhood. If `bun update <transitive-pkg>` pulls unrelated packages, abort and inspect `npm view <pkg> time --json`.

**Cooldown rule:** Only bypass the 3-day `minimumReleaseAge` cooldown for an urgent security fix, with owner sign-off. For this lockfile-only tier, use `bun update <transitive-pkg> --minimum-release-age-excludes=<transitive-pkg>`: `bun install` with that flag keeps the version already in `bun.lock`. Never edit `bunfig.toml`.

## Tier 1b — Bump the direct dependency (exact pin)

Use when no patched version is reachable within current upstream ranges (pinnable bump needed), when the alert is on a direct dependency, or when the parent bump is already due.

1. Run `trail ask "<package> version pin"` (or read `.trail/learnings/` directly if `trail` is not installed) before editing manifests so you do not undo an intentional pin.
2. Follow `.agents/skills/updating-dependencies/SKILL.md` (and its `reference/applying.md`) for all lockstep group mechanics (`typescript` including `@oxlint/plugins`, `alchemy-effect`, `better-auth`, `posthog`, `astro`, `tailwind`, `dev-tooling`, manual/ignored packages) and `patchedDependencies` (`packages/server/patches/`).
3. Check security and policy compliance BEFORE bumping:
   ```bash
   # Check versions, peer deps, engines (Node >=26.13.0), license, and repository:
   npm view <dep>@<candidate> version license engines peerDependencies repository.url
   ```
   - Verify license compliance: CI `dependency-review` (`.github/workflows/ci.yml`) denies `GPL-2.0-*`, `GPL-3.0-*`, `AGPL-3.0-*`, `SSPL-1.0`, and `BUSL-1.1` on added/changed dependencies; `packages/shared` and `packages/skills` (`Apache-2.0`) must never depend on `AGPL-3.0-only`; banned React/retired UI packages (`packages/utils/test/repo-invariants.test.ts`) are forbidden workspace-wide.
   - Verify dual-registry allowlist: if pinning a tarball from `pkg.distilled.cloud` or another external host, confirm the host is declared in `.github/dependabot.yml` (`packages/utils/test/dependabot.test.ts` enforces this alongside `npmjs` with `replaces-base: true`).
4. Edit every workspace `package.json` (and root `package.json`) that declares `<dep>` to the exact version string (no `^` or `~`), then run `bun install` (only bypassing the 3-day cooldown for an urgent security fix with owner sign-off via `bun install --minimum-release-age-excludes=<pkg>`; never edit `bunfig.toml`).

## Tier 2 — Root `package.json` `overrides` (LAST RESORT)

Use ONLY when no Tier 1a or Tier 1b fix exists (for example, an upstream package pins an old vulnerable transitive version and has not yet cut a release).

1. Add an **exact-pinned** entry (no `^` or `~`) in root `package.json` under `"overrides"`:
   ```jsonc
   // package.json
   "overrides": {
     "<pkg>": "<exact-patched-version>"
   }
   ```
2. Add a matching entry to `OVERRIDE_JUSTIFICATIONS` in `packages/utils/test/repo-invariants.test.ts` with both a non-empty `rationale` (referencing the GHSA/CVE and parent package) and a concrete `dropCondition` (when the override can be deleted). Without this, `bun run test:unit` fails.
3. Run `bun install` and verify compatibility with the parent package whose declared range was overridden.

Critical caveats to always state in your diagnosis and PR:

- **Release boundary and external SDKs:** Root `overrides` take effect for the production Docker image (`Dockerfile` uses `--frozen-lockfile`) and for `@peal-social/cli` (`bun build` bundles dependencies into `dist/`), but fixes reach `@peal-social/cli` users and self-hosters only when a new `v*` release / GHCR image is published and users upgrade (already-published versions stay vulnerable). Root `overrides` do not affect external Fern SDK repos (`peal-social/peal-typescript-sdk`, `peal-social/peal-python-sdk`).
- **Temporary measure:** Re-check and drop the override as soon as the upstream parent satisfies the `dropCondition`.

## Non-Bun security alerts (GitHub Actions, Docker / Trivy, CI `dependency-review`)

### GitHub Actions (`actions`)

- Every workflow action in `.github/workflows/*.yml` and `.github/actions/` is pinned to a full 40-char commit SHA with a release-tag comment (e.g., `actions/checkout@<sha> # v7.0.1`).
- Bump both the SHA and the trailing tag comment, verifying the commit matches the tag and respects the 3-day cooldown in `.github/dependabot.yml` (enforced by `.github/zizmor.yml`).
- Verify with `actionlint` and `zizmor --offline .github/` (same checks as the `workflows` job in `.github/workflows/ci.yml`).

### Docker base images & Trivy Code Scanning

- **Trivy Code Scanning findings (`.github/workflows/app-images.yml`):** Inspect the finding with:
  ```bash
  gh api repos/peal-social/peal/code-scanning/alerts/<N> --jq '.most_recent_instance.message.text'
  ```
  This outputs the affected package, installed version, and fixed version.
- **Digest-pinned images across Peal:**
  - `Dockerfile` (`oven/bun:...-slim@sha256:...` — keep both `manifests` and `runner` stages in sync). Note: `.github/dependabot.yml` tracks **only** root `Dockerfile` under `package-ecosystem: docker`.
  - `docker-compose.yaml` (`postgres:18@sha256:...`), `packages/stacks/src/app.stack.ts` (`POSTGRES_IMAGE`, `CLOUDFLARED_IMAGE`), and `packages/stacks/src/uptime.stack.ts` (`GATUS_BASE_IMAGE`, `CADDY_BASE_IMAGE`) — Compose and stack images are bumped by hand; always update **both** Postgres digests (`docker-compose.yaml` and `packages/stacks/src/app.stack.ts`) together (Postgres majors require explicit migration planning).
  - `packages/stacks/docker/postgres-backup/Dockerfile` (takes `PEAL_SERVER_IMAGE` and `POSTGRES_IMAGE` build args from `app-images.yml` / `docker-compose.yaml`).
- **Debian / OS-level Trivy findings:** Peal does not build the upstream base image. `Dockerfile`'s `runner` stage runs `apt-get upgrade -y` at image build time, so Debian fixes arrive when the Peal image is rebuilt (`app-images.yml` uses `--no-cache` — re-run `app-images.yml` on `main`, or bump the `oven/bun` digest).
- Validate `docker-compose.yaml` with:
  ```bash
  BETTER_AUTH_SECRET=local-verify-compose-placeholder-secret-32chars \
  PEAL_ENCRYPTION_KEY=local-verify-compose-placeholder-secret-32chars \
  docker compose config --services
  ```

### CI `dependency-review` failures (`.github/workflows/ci.yml`)

- Read the failed `dependency-review` job log (e.g., `gh run view <run-id> --log-failed`) from `.github/workflows/ci.yml`, which enforces `fail-on-severity: high` and denies licenses `GPL-2.0-*`, `GPL-3.0-*`, `AGPL-3.0-*`, `SSPL-1.0`, and `BUSL-1.1`.
- For a vulnerability failure, trace the added/changed package with `bun why <pkg>` and apply the remediation ladder above (Tier 1a → 1b → 2).
- For a denied-license failure, replace or drop the offending dependency — never weaken `dependency-review` rules.

## Verification

```bash
# Confirm tightly scoped diff:
git diff --stat

# Confirm no vulnerable version remains anywhere in bun.lock or node_modules, and the GHSA is gone:
bun why <pkg>
grep -n '"<pkg>' bun.lock
bun audit

# Confirm build AND full-stack verification both pass:
bun run build
bun run verify
```

Both `bun run build` and `bun run verify` are required: `bun run verify` does NOT run `bun run build` (which builds `@peal-social/cli` `dist/bin.mjs`). Editing `package.json` or `bun.lock` automatically triggers a full sweep in `bun run verify` across `check`, `typecheck`, `fallow-audit`, `test:unit`, `test:prove`, `fern:check`, `docs:check`, `docs:impact`, `test:tear`, `test:tear:browser` (if Chromium headless shell is installed), `site:check`, `compose` (skipped without Docker), `postgres` (skipped without `PEAL_TEST_POSTGRES_URL`), and `mutate:diff`. Run `trail check` before committing.

## Opening a PR

When asked to open a PR:

- Isolate work in a branch or git worktree off `main`.
- Use a Conventional Commit title (`chore(deps): fix <GHSA> by updating <pkg> to <version>`, or `ci: ...` for GitHub Actions, matching `.github/dependabot.yml`).
- Follow `.github/PULL_REQUEST_TEMPLATE.md` (`@peal-social/cli` and `@peal-social/skills` publish from `v*` git tags via `.github/workflows/release.yml` — no separate release-note files are needed).
- Include the alert number, GHSA/CVE ID, affected workspace package(s), reachability/impact assessment, release boundary, and tier chosen.
- When an agent authors the PR body or review comment, end it with the exact agent note from `.github/CONTRIBUTING.md` ("AI-assisted contributions").
- Never include secrets, real customer data, or other products' names.
