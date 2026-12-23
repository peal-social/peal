<p align="center">
  <img src=".github/logo/peal-mark.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">Turn agents into marketers</h1>

<p align="center">
  Peal is the modern marketing infrastructure for teams and agents.
</p>

## What you can do with Peal

- **Publish to eight networks from one draft.** LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky. Peal checks length, media, and each network's rules while you write.
- **Manage Meta and Google Ads without surprises.** Accounts start as read-only. Anyone who edits can propose a change, an owner approves it within the limits you set, and Peal confirms it on the ad network. An owner can roll it back.
- **Give your agent a job.** The MCP server has 18 tools for Claude, Cursor, Codex, VS Code, or any other app that supports MCP. You choose what each agent can do, and some actions always need a person.
- **Get sign-off from clients.** Send a review link that opens on a phone, without an account. On Agency and Scale, clients can connect their own accounts through a link too.
- **Build on the API.** Use it from TypeScript, Python, or the command line, and get webhooks when something happens.
- **Run it yourself.** Peal is open source and installs with Docker Compose as two containers. See [`SELF_HOST.md`](SELF_HOST.md).

[Start for free](https://app.peal.social/onboarding/welcome) · [Read the docs](https://peal.social/docs) · [See pricing](https://peal.social/pricing)

## Workspace layout

Flattened 14-package Bun workspace orchestrated with Vite+ (`vp`), Effect 4, Alchemy (`@alchemy.run/*`), and distilled (`@distilled.cloud/*`):

| Package                              | License                                          | Purpose                                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/shared`](packages/shared) | [Apache-2.0](packages/shared/LICENSE)            | Branded IDs, 8-platform PostText/media specs, Ads schemas, flat pricing rate card, Standard Webhooks                                                                                                                                   |
| [`packages/skills`](packages/skills) | [Apache-2.0](packages/skills/LICENSE)            | Agent skill & plugin manifests (`@peal-social/skills`)                                                                                                                                                                                 |
| [`packages/sdk`](packages/sdk)       | [AGPL-3.0-only](LICENSE) (Apache-2.0 SDK output) | Fern SDK config ([`packages/sdk/fern/generators.yml`](packages/sdk/fern/generators.yml), `org: peal`), OpenAPI 3.1 exporter, and contract suite generating external TypeScript (`@peal-social/sdk`) & Python (`peal-social`) SDK repos |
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

## Quick verification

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
