---
title: ClawHub skill releases must default to the peal org handle
author: Maxime
date: 2026-12-07
branch: fix/clawhub-default-peal-org
id: l-61414d99
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/release.yml"
  - packages/peal-docs/docs/fr/self-hosting/environment-variables.mdx
  - packages/peal-docs/docs/self-hosting/environment-variables.mdx
  - scripts/publish-skills.test.ts
  - scripts/publish-skills.ts
---

## Decided
- Default `CLAWHUB_OWNER_HANDLE` to `"peal"` in `scripts/publish-skills.ts` and `.github/workflows/release.yml` instead of falling back to `Clawhub.whoami`. A personal API token (`CLAWHUB_TOKEN`) resolves to the operator's personal handle via `whoami`, which accidentally creates a separate skill on their personal profile instead of updating the `peal` organisation (`https://clawhub.ai/peal#skills`).
- Keep the repo copy of `packages/peal-skills/skills/peal/` under Apache-2.0 and rewrite only the ClawHub upload bundle (`SKILL.md` frontmatter `license: MIT-0`, omitting `LICENSE`), because ClawHub rejects non-`MIT-0` license terms on upload.
- Use `GET /api/v1/skills/peal/versions/<version>/publication?ownerHandle=peal` (authenticated) when checking a freshly uploaded version: ClawHub withholds `pending_checks` versions (`clawscan`, `trufflehog`) from `GET /api/v1/skills/peal/versions/<version>`, returning 404 until checks pass.

## Tried and ruled out
- Falling back to `Clawhub.whoami` when `CLAWHUB_OWNER_HANDLE` is unset: published `0.2.0` onto the operator's personal profile instead of the `peal` org, requiring `Clawhub.deleteSkill` cleanup and a manual re-publish with `ownerHandle: "peal"`.

## In the code
- `scripts/publish-skills.ts`: `DEFAULT_CLAWHUB_OWNER_HANDLE = "peal"`
- `scripts/publish-skills.test.ts`: E2E test asserting `ownerHandle: "peal"` without calling `/api/v1/whoami`
- `.github/workflows/release.yml`: `skills-publish-clawhub` job sets `CLAWHUB_OWNER_HANDLE: ${{ vars.CLAWHUB_OWNER_HANDLE || 'peal' }}` and environment URL `https://clawhub.ai/peal/peal`
- `packages/peal-docs/docs/self-hosting/environment-variables.mdx` and `packages/peal-docs/docs/fr/self-hosting/environment-variables.mdx`
