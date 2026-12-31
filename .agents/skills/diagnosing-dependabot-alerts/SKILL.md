---
name: diagnosing-dependabot-alerts
description: Diagnoses GitHub Dependabot and security alerts in the Peal monorepo and selects the least-invasive fix. Use when investigating a Dependabot alert, GHSA/CVE advisory, Trivy container finding, `dependency-review` failure, or security update PR. Traces the vulnerable package to the exact affected workspace package(s) under `packages/`, evaluates shipping surfaces (npm packages, Docker image, external Fern SDKs, dev tooling), assesses real reachability, and prefers an in-package exact-pin or lockfile fix over a root `package.json` `overrides` entry (which is a last resort and requires `OVERRIDE_JUSTIFICATIONS`).
---

# Diagnosing Dependabot Alerts

Investigate a Dependabot or security alert in `peal-social/peal` (flattened 14-package Bun workspace running `bun@1.4.5` and Node `>=26.13.0`), identify the exact affected package(s) and shipping surfaces, assess real-world exploitability, and pick the least-invasive fix. Default output is a diagnosis; only make changes when asked.

## Constraints

- **Diagnose first, never jump to root `overrides`:** Root-level `package.json` `overrides` are the LAST resort — follow the remediation ladder below.
- **Root `overrides` are restricted and temporary:** In Peal, every root `overrides` entry MUST be exact-pinned (no `^` or `~`) AND have an explicit `rationale` and `dropCondition` in `OVERRIDE_JUSTIFICATIONS` inside `packages/utils/test/repo-invariants.test.ts` (otherwise `bun run test:unit` fails). Root `overrides` apply only to this repo's install root (taking effect for the `ghcr.io/peal-social/peal` Docker image built with `--frozen-lockfile` and for `@peal-social/cli` because `bun build` bundles dependencies into `dist/`). They do not affect external Fern SDK repos (`peal-social/peal-typescript-sdk`, `peal-social/peal-python-sdk`), and fixes reach `@peal-social/cli` users and self-hosters only when a new `v*` release / GHCR image is published and users upgrade (already-published versions stay vulnerable).
- **Exact version pins everywhere:** Every `dependencies` and `devDependencies` entry across root `package.json` and all 14 `packages/*/package.json` manifests MUST be exact-pinned (no `^` or `~`), enforced by `packages/utils/test/repo-invariants.test.ts`.
- **3-day supply-chain cooldown:** `bunfig.toml` sets `minimumReleaseAge = 259200` (3 days), matching `.github/dependabot.yml` (`cooldown: default-days: 3`, enforced by `.github/zizmor.yml`). Only bypass the 3-day `minimumReleaseAge` cooldown for an urgent security fix, with owner sign-off: `bun update <pkg> --minimum-release-age-excludes=<pkg>` for a lockfile-only refresh (Tier 1a), or `bun install --minimum-release-age-excludes=<pkg>` after editing a manifest pin or override (Tiers 1b and 2). Never edit `bunfig.toml`.
- **Reachable is not pinnable:** Even though Peal exact-pins direct workspace dependencies, upstream packages declare semver ranges on their own transitive dependencies. A patched transitive being resolvable inside those upstream ranges (a `bun.lock` float) is weaker than bumping the direct dependency to a version whose own transitive ranges guarantee the patch. Always distinguish the two.
- **Assess real impact across Peal's surfaces:** Check whether the vulnerable code actually ships in `@peal-social/cli`, `@peal-social/skills`, the `ghcr.io/peal-social/peal` Docker image (`Dockerfile` prunes `z3-solver`, `oxc-parser`, `rolldown`, and unused `@distilled.cloud/gcp` services), or external Fern SDK repos (`peal-social/peal-typescript-sdk`, `peal-social/peal-python-sdk`), and whether untrusted input can reach it.
- **Respect license, banned-package, and registry invariants:** `packages/shared` and `packages/skills` (`Apache-2.0`) must never depend on `AGPL-3.0-only` packages; CI `dependency-review` in `.github/workflows/ci.yml` denies `GPL-2.0-*`, `GPL-3.0-*`, `AGPL-3.0-*`, `SSPL-1.0`, and `BUSL-1.1`; React and retired UI packages are banned workspace-wide; any new external tarball host pinned in a manifest must be allowlisted in `.github/dependabot.yml` (`packages/utils/test/dependabot.test.ts`).

## Workflow

Follow these steps in order. Run `trail ask "<package> version pin"` first (or read `.trail/learnings/` directly if `trail` is not installed) to check for known pins, lockstep constraints, or prior decisions on the package. Load [reference/remediation-strategies.md](reference/remediation-strategies.md) before proposing any fix.

```
1. Fetch alert details        → gh api + bun audit (ecosystem, package, ranges, patched version)
2. Trace to affected package  → bun why, bun pm ls --all, bun.lock → packages/*
3. Assess real impact         → shipping surface, Docker pruning, untrusted-input reachability
4. Choose remediation         → remediation ladder (least-invasive first)
5. Verify (only if changing)  → scoped diff, bun audit clean, bun run build + bun run verify
```

### 1. Fetch alert details

The alert number is the last path segment of the URL (`.../dependabot/<N>`).

```bash
gh api repos/peal-social/peal/dependabot/alerts/<N> | jq '{
  state,
  ecosystem: .dependency.package.ecosystem,
  package: .dependency.package.name,
  scope: .dependency.scope,
  relationship: .dependency.relationship,
  manifest: .dependency.manifest_path,
  ghsa: .security_advisory.ghsa_id,
  cve: .security_advisory.cve_id,
  severity: .security_advisory.severity,
  summary: .security_advisory.summary,
  matched_range: .security_vulnerability.vulnerable_version_range,
  first_patched: .security_vulnerability.first_patched_version.identifier,
  all_ranges: [.security_advisory.vulnerabilities[] | {range: .vulnerable_version_range, patched: .first_patched_version.identifier}]
}'
```

Record `.dependency.package.ecosystem` (normally `npm` for Bun workspaces or `actions` for GitHub Actions, never `bun` or `docker`; any other value, such as `maven`, usually points to a stale manifest) and `.dependency.relationship` (`direct`, `transitive`, `inconclusive`, or `unknown`), along with the vulnerable package name and every `{vulnerable range → first patched}` pair.

- **Stale alerts:** If `.dependency.manifest_path` no longer exists in the repo, report the alert as stale rather than chasing a deleted manifest or lockfile.
- **Dependabot blind spot (`bun.lock`):** GitHub's dependency graph / Dependabot reads `package.json` manifests, NOT `bun.lock` — so Bun transitive dependencies (e.g. `ws`, `jose`, `tldts`) do not appear in Dependabot alerts. Always run `bun audit` as well during diagnosis to surface transitive advisories in `bun.lock`.
- **Other security alert sources:** Container CVEs come from Trivy Code Scanning (`.github/workflows/app-images.yml`), Docker base-image updates from Dependabot `docker` updates (`.github/dependabot.yml`), and PR dependency failures from CI `dependency-review` (`.github/workflows/ci.yml`). Follow the dedicated procedures for `actions`, Docker / Trivy Code Scanning, and CI `dependency-review` in [reference/remediation-strategies.md](reference/remediation-strategies.md).

### 2. Trace to the exact affected Peal package(s)

Find every installed version and walk the dependency chain up to root `package.json` or one of the 14 workspace manifests under `packages/{shared,skills,domain,server,ui,app,cli,emails,site,stacks,e2e,sdk,oxlint,utils}`. See [reference/remediation-strategies.md](reference/remediation-strategies.md) for the full Bun tracing recipe. In short:

1. `bun audit` — surface all advisories resolved in `bun.lock` (including Bun transitives Dependabot misses).
2. `bun why <pkg>` — shows the exact workspace packages and dependency chains pulling `<pkg>`.
3. `grep -n '"<pkg>' bun.lock` and `bun pm ls --all | grep <pkg>` — list every resolved version and confirm which match the vulnerable range.
4. For each owning workspace package, classify its exposure:
   - **Published npm (`@peal-social/cli` / `@peal-social/skills`):** `@peal-social/cli` (`packages/cli`, `AGPL-3.0-only`) has no runtime `dependencies` and bundles its `devDependencies` into `dist/bin.mjs` and `dist/index.mjs`; `@peal-social/skills` (`packages/skills`, `Apache-2.0`) has zero dependencies.
   - **Docker container (`ghcr.io/peal-social/peal`):** `Dockerfile` installs production dependencies of `@peal/server` (`--frozen-lockfile --production --omit=peer`) plus the built `@peal/app` static bundle, and explicitly prunes `z3-solver`, `oxc-parser`, `rolldown`, and unused `@distilled.cloud/gcp` services (keeping only `youtube_v3.ts` and `googleads_v26.ts`). Trivy scans the merged multi-arch image for fixable `CRITICAL,HIGH` CVEs in `.github/workflows/app-images.yml`.
   - **External Fern SDKs:** `peal-social/peal-typescript-sdk` (`@peal-social/sdk`) and `peal-social/peal-python-sdk` (`peal-social`) are generated by `.github/workflows/fern-sdks.yml` from `packages/sdk/fern/generators.yml` — alerts in those repos must be fixed in their generator config or custom wrappers, not in this repo's `bun.lock` or root `overrides`.
   - **Private / dev-only tooling:** root `devDependencies`, `packages/e2e`, `packages/utils`, `packages/oxlint`, `packages/site` build plugins, or test harnesses that never ship in production.

### 3. Assess real impact

Before recommending urgency, verify whether the vulnerable code path is reachable with untrusted input in Peal:

- Check whether the ancestor is imported in runtime `src/` files or only in build, lint, proof, or test scripts.
- Check whether `Dockerfile` strips the package from the production container image (for example, `z3-solver`, `oxc-parser`, and `rolldown` are deleted in the `prod-deps` stage, so a runtime CVE in them cannot trigger in the deployed server container, though it still affects local dev/CI).
- Check what input reaches the affected API (internal build inputs, schema definitions, or static Astro build content vs. untrusted HTTP payloads, webhook bodies, OAuth callbacks, or uploaded media).
- State the release boundary clearly: fixes reach `@peal-social/cli` users and self-hosters only when a new `v*` release / GHCR image is published and users upgrade (already-published versions stay vulnerable).

State the practical impact explicitly in the diagnosis; it governs urgency and whether a lockfile refresh or deferred upgrade is acceptable.

### 4. Choose remediation (least-invasive first)

**Load [reference/remediation-strategies.md](reference/remediation-strategies.md) now.** Apply the ladder in order and stop at the first tier that resolves the alert cleanly without breaking lockstep constraints:

| Tier | Fix                                                         | Scope                                        | Effect on Peal's shipped builds                                                                                                         |
| ---- | ----------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1a   | In-range transitive refresh (`bun.lock` only)               | Affected pkg's transitive tree               | Fixes container (`--frozen-lockfile`) and bundled `@peal-social/cli` at next release; reachable only (parent semver range unchanged)    |
| 1b   | Exact-pin bump of the direct dep in owning `package.json`   | Affected `packages/*/package.json` (or root) | Fixes repo, container, and bundled CLI at next release; pinnable when the new parent version's range excludes the vulnerable transitive |
| 2    | Root `package.json` `overrides` + `OVERRIDE_JUSTIFICATIONS` | This repo's install root only                | Fixes container (`--frozen-lockfile`) and bundled CLI at next release; does not affect external Fern SDK repos — last resort            |

- Prefer **1a** when a patched transitive version is already reachable within existing upstream semver ranges, satisfies the 3-day cooldown, and passes tests — because `Dockerfile` installs with `--frozen-lockfile` and `@peal-social/cli` bundles dependencies at build time, a Tier 1a `bun.lock` refresh fixes what ships in Peal's container and CLI build.
- Use **1b** when no patched version is reachable within current ranges (pinnable bump needed), when the direct dependency itself is vulnerable, or when the parent bump is already due. Follow `.agents/skills/updating-dependencies/SKILL.md` for lockstep group and `patchedDependencies` mechanics before bumping.
- Use **2** only when no Tier 1a or Tier 1b option exists. You MUST exact-pin the override (no `^`/`~`), document `rationale` and `dropCondition` in `OVERRIDE_JUSTIFICATIONS` (`packages/utils/test/repo-invariants.test.ts`), and explicitly note the release boundary (fixes reach `@peal-social/cli` users and self-hosters only after a new `v*` release / GHCR image; external Fern SDK repos are unaffected).

### 5. Verify (only when making changes)

- `git diff --stat` — confirm the diff is tightly scoped (`bun.lock`, plus only the affected `package.json` / `packages/server/patches/*` / `repo-invariants.test.ts` if needed).
- Confirm NO version matching the vulnerable range remains in `bun.lock` (`bun why <pkg>` and `grep -n '"<pkg>' bun.lock`) and run `bun audit` to confirm the GHSA is gone.
- Confirm no `^` or `~` ranges were introduced and every override has an `OVERRIDE_JUSTIFICATIONS` entry.
- Run `bun run build` AND `bun run verify` (`bun run verify` automatically triggers a full sweep when `package.json` or `bun.lock` changes, but does NOT run `bun run build`, which builds `@peal-social/cli` `dist/bin.mjs`). Run `trail check` before committing.

## Reference Files Available

- [reference/remediation-strategies.md](reference/remediation-strategies.md) — Bun tracing recipe, Peal exposure surface matrix, reachable-vs-pinnable analysis, per-tier commands, Actions/Docker/Trivy/`dependency-review` procedures, and PR conventions.

## Common Mistakes Checklist

Verify you are NOT doing these:

- [ ] Relying only on GitHub Dependabot alerts without running `bun audit` (Dependabot reads `package.json`, not `bun.lock`, so it misses Bun transitives)
- [ ] Chasing a stale alert whose `manifest_path` no longer exists in the repository
- [ ] Adding a root `package.json` `overrides` entry as the first (or undocumented) fix
- [ ] Adding a root `package.json` `overrides` entry without a matching `rationale` + `dropCondition` in `OVERRIDE_JUSTIFICATIONS` (`packages/utils/test/repo-invariants.test.ts`)
- [ ] Introducing `^` or `~` version ranges in any workspace `package.json` or root `overrides`
- [ ] Assuming a fix protects already-published `@peal-social/cli` / GHCR versions or external Fern SDK repos (users must upgrade to a new `v*` release / image; Fern SDKs are generated separately)
- [ ] Treating a lockfile float ("reachable") as a guaranteed manifest pin ("pinnable")
- [ ] Skipping `bun why` / `bun.lock` tracing and failing to name the exact owning `packages/*` workspace(s)
- [ ] Ignoring `Dockerfile` pruning or assuming a dev/build-only dependency is runtime-exploitable in production
- [ ] Bumping one package out of a lockstep group or skipping `bun run build` alongside `bun run verify`
- [ ] Bypassing the 3-day `minimumReleaseAge` cooldown silently or editing `bunfig.toml` (only bypass for an urgent security fix, with owner sign-off, via `--minimum-release-age-excludes=<pkg>` on `bun update` (Tier 1a) or `bun install` (Tiers 1b and 2))
- [ ] Making changes when only a diagnosis was requested

> Adapted from [medusajs/medusa](https://github.com/medusajs/medusa) under the MIT License (see [LICENSE](LICENSE)).
