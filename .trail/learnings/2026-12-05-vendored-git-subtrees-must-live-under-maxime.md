---
title: Vendored git subtrees must live under a vendor/ segment so GitHub skips Dependabot alerts
author: Maxime
date: 2026-12-05
branch: t3/51ec805c
id: l-4a2fedee
scope: repo
status: active
src: agent
touches:
  - ".agents/skills.json"
  - ".github/CONTRIBUTING.md"
  - ".github/dependabot.yml"
  - ".github/workflows/subtrees.yml"
  - AGENTS.md
  - scripts/ci-plan.test.ts
  - scripts/hk-staged.test.ts
  - scripts/subtrees.test.ts
  - scripts/subtrees.ts
---

## Decided
- Keep vendored upstream git subtrees (`alchemy`, `effect`, `distilled`) under `.repos/vendor/<name>` instead of `.repos/<name>`.
- GitHub's dependency graph only skips manifests stored under directory names matching its vendored-dependency regexes (`(^|/)vendors?/`, `(^|/)[Ee]xtern(als?)?/`, `(3rd|[Tt]hird)[-_]?[Pp]arty/`, `(^|/)[Vv]+endor/`). Using `.repos/vendor/` keeps the top-level directory hidden (`.repos/`) while ensuring zero Dependabot security alerts are created for vendored packages and preventing ~780 vendored manifests from exhausting GitHub's 150-manifest dependency graph cap.

## Tried and ruled out
- `.github/dependabot.yml` (`exclude-paths` and `directories: ["/.repos/**/*"]` with `ignore: dependency-name: "*"`): stops Dependabot version and security update PRs, but does NOT affect GitHub's dependency graph or Dependabot security alerts.
- `.gitattributes` (`.repos/** linguist-vendored`): collapses diffs and hides language stats, but GitHub's dependency graph ignores `linguist-vendored`.
- GitHub Actions workflow calling `PATCH /repos/{owner}/{repo}/dependabot/alerts/{alert_number}` with `GITHUB_TOKEN`: `GITHUB_TOKEN` only supports `vulnerability-alerts: read` (never `write`), and `security-events: write` only covers Code Scanning.
- GitHub Dependabot auto-triage rules: cannot be configured via file or REST/GraphQL API (UI-only, limited to 10 custom rules per repository, and manifest filters target individual paths rather than recursive globs).

## In the code
- `scripts/subtrees.ts` (`subtrees` prefixes under `.repos/vendor/<name>`)
- `scripts/subtrees.test.ts` (regression test enforcing `(?:^|\/)vendors?\/` on every subtree prefix)
- `.agents/skills.json` (`.repos/vendor/distilled/.agents/skills`, `.repos/vendor/alchemy/.agents/skills`)
- `.github/dependabot.yml` (keeps `/.repos/**/*` ignore blocks as defense in depth)
