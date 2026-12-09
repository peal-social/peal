---
title: Allowlist external preview tarball hosts in Dependabot with npmjs as base registry
author: Maxime
date: 2026-12-09
branch: t3/fix-ci-job-failure
id: l-ebcadc60
scope: repo
status: active
src: agent
touches:
  - ".github/dependabot.yml"
  - scripts/subtrees.test.ts
  - bun.lock
  - package.json
---

## Decided

- Declare `pkg.distilled.cloud` as an anonymous `npm-registry` in `.github/dependabot.yml` and attach it to the root `bun` update entry, alongside an explicit `npmjs` (`https://registry.npmjs.org`) registry with `replaces-base: true`.
- Dependabot runs with `proxy-egress-enforce: true` (`dependabot/proxy`). Any URL dependency host not in `dependabot/proxy`'s static defaults (`egress_allowlist_defaults.yaml`) is blocked with `403 * egress not allowlisted <host>`, which `BunLockfileUpdater` surfaces as `private_source_authentication_failure` and breaks every Bun update in the job.
- Declaring `npmjs` with `replaces-base: true` alongside `pkg-distilled-cloud` is necessary because `dependabot-core`'s Bun `RegistryFinder` falls back to `first_registry_with_dependency_details` whenever `locked_registry` (always nil for `bun.lock`) and `configured_registry` are nil, which would otherwise probe `pkg.distilled.cloud` with 404s for every dependency in `bun.lock` on every update.

## Tried and ruled out

- Replacing the 9 `pkg.distilled.cloud` PR URLs with npm releases: all 9 upstream PRs merged on Dec 4-7, but `alchemy-run/distilled` has not published an npm release since `1.0.0-rc.23` (Dec 3), so 4 packages (`clawhub`, `mcp-registry`, `reddit-ads`, `snapchat`) are 404 on npm, and Peal regularly pins unreleased distilled PRs to `pkg.distilled.cloud`.
- Declaring only `pkg-distilled-cloud` without `npmjs` `replaces-base: true` (or a root `.npmrc`): causes `Bun::Package::RegistryFinder` and `NpmrcBuilder#dependency_urls` to probe `https://pkg.distilled.cloud/<pkg>` for every package in `bun.lock` (~1,500 sequential 404s per update attempt).
- Using `type: git` for `pkg.distilled.cloud`: Dependabot requires `username`/`password` for `type: git`, whereas `dependabot/proxy` natively supports anonymous `npm-registry` entries (PR #303) without attaching an `Authorization` header.

## Watch out

- Any new external tarball host pinned in a workspace `package.json` will hit the same proxy block unless allowlisted in `.github/dependabot.yml`; enforced by the invariant test in `scripts/subtrees.test.ts`.
- Public preview hosts like `pkg.distilled.cloud` can also be proposed upstream to `dependabot/proxy`'s `internal/handlers/egress_allowlist_defaults.yaml` (next to `pkg.pr.new`).

In the code:

- `.github/dependabot.yml` (`registries.npmjs`, `registries.pkg-distilled-cloud`, root `bun` update `registries`)
- `scripts/subtrees.test.ts` (external URL host allowlist + `replaces-base: true` invariant test)
