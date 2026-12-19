<p align="center">
  <img src=".github/logo/peal-mark.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">Peal</h1>

<p align="center">
  Open-source social media &amp; ads control plane for teams and AI agents—schedule across 8 social networks, manage Meta &amp; Google Ads through one curated MCP/API, and approve every draft post and ad spend change in one click.
</p>

## What Peal V2 includes

- **8 Social Networks:** LinkedIn (personal + page, first comment, PDF/carousel), X (threads + self-reply), Instagram (feed, carousels, Reels, Stories photo/video, zero re-compression), Facebook Pages, TikTok (Direct Post + Draft/Inbox mode + live visibility verification), YouTube (Shorts + video), Threads, and Bluesky (images + preserved link cards).
- **Meta Ads & Google Ads (Safety-First):** Unified read-only performance sync with explicit attribution windows and conversion actions (strictly separated from organic metrics), 1-click Meta Post Boost under owner-set spend caps, and a human-approved **Change Sheet** (`current → proposed` diff, rationale, hard spend caps, live verification, and 1-click rollback).
- **Zero-Login Agency Approvals & Client Connect:** Mobile-first weekly batch review links (`/review/:token`) with reviewer audit trail and zero-password client OAuth connect links (`/connect/:token`).
- **Curated Developer & AI Surface:** OpenAPI 3.1 REST API, standalone Apache-2.0 TypeScript (`@peal-social/sdk`) & Python (`peal-social`) SDKs generated via Fern, CLI (`@peal-social/cli`), OAuth 2.1 Remote MCP server (17 focused tools), Standard Webhooks (HMAC-SHA256), and Agent Skill (`@peal-social/skills`).
- **Transparent Flat USD Pricing:** Self-hosted AGPL-3.0 (`$0`, unlimited) · Cloud Free (`$0/mo`, 3 connections) · Cloud Pro (`$29/mo`, 10 connections + Ads) · Cloud Agency (`$49/mo`, 30 connections + Ads + unlimited review/connect links) · Cloud Scale (`$99/mo`, 100 connections + Ads).

## Workspace Layout

Flattened 14-package Bun workspace orchestrated with Vite+ (`vp`), Effect 4, Alchemy (`@alchemy.run/*`), and distilled (`@distilled.cloud/*`):

| Package                              | License                                          | Purpose                                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/shared`](packages/shared) | [Apache-2.0](packages/shared/LICENSE)            | Branded IDs, 8-platform PostText/media specs, Ads schemas, flat pricing rate card, Standard Webhooks                                                                                                                                   |
| [`packages/skills`](packages/skills) | [Apache-2.0](packages/skills/LICENSE)            | Agent skill & plugin manifests (`@peal-social/skills`)                                                                                                                                                                                 |
| [`packages/sdk`](packages/sdk)       | [AGPL-3.0-only](LICENSE) (Apache-2.0 SDK output) | Fern SDK config ([`packages/sdk/fern/sdk-config.yml`](packages/sdk/fern/sdk-config.yml), `org: peal`), OpenAPI 3.1 exporter, and contract suite generating external TypeScript (`@peal-social/sdk`) & Python (`peal-social`) SDK repos |
| [`packages/domain`](packages/domain) | [AGPL-3.0-only](LICENSE)                         | 7 lean `@alchemy.run/domain` models (`access`, `accounts`, `publishing`, `reviews`, `ads`, `analytics`, `billing`)                                                                                                                     |
| [`packages/server`](packages/server) | [AGPL-3.0-only](LICENSE)                         | Effect HTTP API, Effect Cluster, Drizzle (Effect), Better Auth, 8 social + 2 ads adapters, Remote MCP, PostHog capture                                                                                                                 |
| [`packages/ui`](packages/ui)         | [AGPL-3.0-only](LICENSE)                         | Shared tokens & brand mark (`./tokens`), Astro marketing blocks (`./marketing`), Effect UI primitives & shell (`./app`)                                                                                                                |
| [`packages/app`](packages/app)       | [AGPL-3.0-only](LICENSE)                         | Effect UI webapp built with Vite 8, `@effect/ui-devtools`, and PostHog                                                                                                                                                                 |
| [`packages/cli`](packages/cli)       | [AGPL-3.0-only](LICENSE)                         | Official CLI (`@peal-social/cli`)                                                                                                                                                                                                      |
| [`packages/emails`](packages/emails) | [AGPL-3.0-only](LICENSE)                         | Core transactional email templates                                                                                                                                                                                                     |
| [`packages/site`](packages/site)     | [AGPL-3.0-only](LICENSE)                         | Unified Astro 7 marketing, docs, blog, platform specs, OpenAPI reference, and site verification scripts (`packages/site/scripts`)                                                                                                      |
| [`packages/stacks`](packages/stacks) | [AGPL-3.0-only](LICENSE)                         | Alchemy Infrastructure-as-Effect deployment stacks                                                                                                                                                                                     |
| [`packages/e2e`](packages/e2e)       | [AGPL-3.0-only](LICENSE)                         | Playwright, Chrome DevTools CLI, Effect UI DevTools MCP, and Tear suites                                                                                                                                                               |
| [`packages/oxlint`](packages/oxlint) | [AGPL-3.0-only](LICENSE)                         | Custom Effect and Effect UI Oxlint JS plugins (`@peal/oxlint`; see [`NOTICE`](NOTICE))                                                                                                                                                 |
| [`packages/utils`](packages/utils)   | [AGPL-3.0-only](LICENSE)                         | Shared repo-wide tooling, docs generator, drift gates, PR artifacts, and repository invariant tests                                                                                                                                    |

## Quick Verification

```sh
bun install
bun run check       # format + effect-tsgo oxlint (0 warnings, 0 errors)
bun run typecheck   # tsrs + workspace typecheck via Vite+
bun run test        # repo invariants + package unit tests
bun run build       # cached workspace build via Vite+
```

See [`.github/CONTRIBUTING.md`](.github/CONTRIBUTING.md), [`.github/DEVELOPMENT.md`](.github/DEVELOPMENT.md), and [`DESIGN.md`](DESIGN.md) for contributor workflows and design tokens.

## Licensing

Peal is licensed under [`AGPL-3.0-only`](LICENSE) (see [`NOTICE`](NOTICE)), except for the in-repo integration packages — [`packages/shared`](packages/shared) and [`packages/skills`](packages/skills) — and the external Fern-generated TypeScript and Python SDK repositories (`peal-social/peal-typescript-sdk`, `peal-social/peal-python-sdk`), which are licensed under `Apache-2.0` and never depend on any `AGPL-3.0-only` package.
