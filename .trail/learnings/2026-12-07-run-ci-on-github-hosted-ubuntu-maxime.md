---
title: "Run CI on GitHub-hosted ubuntu-latest runners, not Blacksmith"
author: Maxime
date: 2026-12-07
branch: ci/remove-blacksmith-early-plan
id: l-7e7582a1
scope: repo
status: active
src: agent
touches:
  - ".github/actions/setup/action.yml"
  - ".github/workflows/blacksmith-probe.yml"
  - ".github/workflows/ci.yml"
  - ".github/workflows/nx-cache.yml"
  - fallow-baselines/dead-code.json
  - fallow-baselines/health.json
  - scripts/ci-plan.ts
  - scripts/publish-skills.ts
  - scripts/release.test.ts
  - scripts/release.ts
---

## Decided

- Use GitHub-hosted `ubuntu-latest` runners for all Linux CI and cache-seeding jobs, removing the `runner` probe job, `blacksmith-probe.yml`, and Blacksmith cache-seeding jobs. The owner explicitly rejected Blacksmith runners as too expensive for this public repository (GitHub-hosted `ubuntu-latest` is $0/month on public repos).
- Run `scripts/ci-plan.ts` (made zero-dependency via `scripts/json.ts` and `scripts/semver.ts`) before `./.github/actions/setup` on every conditional CI job so jobs skipped by PR selection exit in ~5s without downloading `node_modules` or starting Postgres/Mailpit containers.

## Tried and ruled out

- Blacksmith `blacksmith-4vcpu-ubuntu-2604` runners with an automatic fallback `runner` probe job: too expensive, and the `runner` gate serialized every CI job behind an extra `ubuntu-latest` boot + probe check.

## Watch out

- GitHub's free public-repo concurrency cap is 20 concurrent jobs, so keeping skipped PR jobs out of the 1 GB `node_modules` cache download is critical to avoid Wait p95 queue pileups.

In the code:

- `.github/workflows/ci.yml`, `.github/workflows/nx-cache.yml`, `.github/actions/setup/action.yml`
- `scripts/ci-plan.ts`, `scripts/json.ts`, `scripts/semver.ts`
