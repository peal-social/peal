<!-- prettier-ignore -->
<div align="center">

<a href="https://peal.social">
  <img src=".github/logo/peal-cube.svg" alt="Peal" width="112" height="112" />
</a>

# Peal

_Open-source social media scheduling platform and unified API for teams, developers, and AI agents._

[![CI](https://img.shields.io/github/actions/workflow/status/peal-social/peal/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/peal-social/peal/actions/workflows/ci.yml)
[![@peal-social/sdk on npm](https://img.shields.io/npm/v/@peal-social/sdk?style=flat-square&label=%40peal-social%2Fsdk&color=ffca00)](https://www.npmjs.com/package/@peal-social/sdk)
[![@peal-social/cli on npm](https://img.shields.io/npm/v/@peal-social/cli?style=flat-square&label=%40peal-social%2Fcli&color=b9a6ff)](https://www.npmjs.com/package/@peal-social/cli)
[![@peal-social/n8n-nodes-peal on npm](https://img.shields.io/npm/v/@peal-social/n8n-nodes-peal?style=flat-square&label=n8n&color=7c84f7)](https://www.npmjs.com/package/@peal-social/n8n-nodes-peal)
<br />
[![OpenAPI 3.1](https://img.shields.io/badge/OpenAPI-3.1-415eee?style=flat-square)](https://docs.peal.social/reference)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square)](#licensing)
[![Discord](https://img.shields.io/badge/Discord-Join-5865f2?style=flat-square&logo=discord&logoColor=white)](https://discord.gg/VBZ5pPT9ss)

⭐ If Peal helps your workflow, star it on GitHub to help others find it.

[Overview](#overview) • [Features](#features) • [Platforms](#platforms) • [Developer tools](#developer-tools) • [Self-hosting](#self-hosting) • [Local development](#local-development) • [Pricing](#pricing) • [Licensing](#licensing) • [Resources](#resources)

</div>

Peal lets you write a post once and schedule it across 12 social networks and 3 chat platforms, publish articles to 4 blog platforms, and track ad accounts alongside organic results. Teams work in the web app, while developers and AI agents connect through the OpenAPI 3.1 HTTP API, TypeScript SDK, CLI, remote MCP server, or n8n nodes.

> [!WARNING]
> Peal is built in the open and has not reached its first stable release yet. The hosted service at [app.peal.social](https://app.peal.social) is an early preview.

## Overview

Peal is an [Nx](https://nx.dev) monorepo on Bun and TypeScript built with [Effect 4](https://effect.website) and [Alchemy](https://alchemy.run) (`@alchemy.run/domain`). Domain models live once as pure packages: the server hosts them on Effect Cluster over Postgres (with Drizzle) and S3-compatible object storage, while the web app, HTTP API, CLI, and MCP server call their APIs directly.

```mermaid
flowchart LR
  clients["Web browsers, CLI, MCP, API clients"] -->|HTTPS| web["Web app (Effect UI + Vite)"]
  web -->|"/api/* & /.well-known/oauth-*"| api["API service (peal-server)"]
  api --> runners["Effect Cluster runners"]
  api --> db[("Postgres")]
  runners --> db
  runners --> s3[("S3 media store")]
  runners --> platforms["Social, chat, blog & ad APIs"]
```

<details>
<summary><strong>Monorepo packages</strong></summary>

| Package                                            | Description                                                                                                                                                                         |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/peal-domain`](packages/peal-domain)     | Isolated domain models on `@alchemy.run/domain` (publishing, social accounts, media, inbox, analytics, automations, ads, blogs, access, billing, webhooks, short links, audit logs) |
| [`packages/peal-contract`](packages/peal-contract) | Public HTTP API contract (`HttpApi`), shared platform rules, rate card, and OpenAPI 3.1 spec                                                                                        |
| [`packages/peal-server`](packages/peal-server)     | Hosts every domain model on Effect Cluster, Drizzle stores, public API, auth, MCP, and staff routes                                                                                 |
| [`packages/peal-web`](packages/peal-web)           | Web application built with Effect UI, Vite 8, and Tiptap                                                                                                                            |
| [`packages/peal-ui`](packages/peal-ui)             | Shared design system, Tailwind CSS v4 tokens, and brand marks                                                                                                                       |
| [`packages/peal-sdk`](packages/peal-sdk)           | Official TypeScript SDK (`@peal-social/sdk`), generated from OpenAPI 3.1 with zero runtime dependencies                                                                             |
| [`packages/peal-cli`](packages/peal-cli)           | Official command-line tool (`@peal-social/cli`) for terminals, CI/CD, and coding agents                                                                                             |
| [`packages/peal-mcp`](packages/peal-mcp)           | Remote MCP server with OAuth 2.1 and per-provider curated tool visibility                                                                                                           |
| [`packages/peal-skills`](packages/peal-skills)     | Agent plugin manifests and [Agent Skills](packages/peal-skills/skills/peal/SKILL.md) for Claude, Codex, Cursor, Hermes, and OpenClaw                                                |
| [`packages/peal-n8n`](packages/peal-n8n)           | Verified n8n community nodes (`@peal-social/n8n-nodes-peal`, MIT license) for actions and webhook triggers                                                                          |
| [`packages/peal-ai`](packages/peal-ai)             | Writing assistant and AI agent session processes on `@alchemy.run/ai`                                                                                                               |
| [`packages/peal-stacks`](packages/peal-stacks)     | Alchemy infrastructure stacks for local dev, self-hosting, production, telemetry, and uptime                                                                                        |
| [`packages/peal-docker`](packages/peal-docker)     | Container Dockerfiles built by the Alchemy stacks                                                                                                                                   |
| [`packages/peal-docs`](packages/peal-docs)         | English and French documentation site with generated API reference                                                                                                                  |
| [`packages/peal-site`](packages/peal-site)         | Marketing site (Astro), platform spec reference, legal pages, and machine-readable indexes                                                                                          |
| [`packages/peal-blog`](packages/peal-blog)         | Engineering blog and guides                                                                                                                                                         |
| [`packages/peal-emails`](packages/peal-emails)     | Transactional email templates and local preview server                                                                                                                              |

</details>

## Features

- **Compose and schedule:** Write once with per-channel text, media, and option overrides. Supports multi-part threads, images, videos, PDF documents, alt text, a drag-and-drop calendar, queues, a searchable media library, a writing assistant (Anthropic or any OpenAI-compatible model), and a timeline video editor.
- **No duplicate posts:** Transient failures retry at 1, 5, 15, 60, and 60 minutes before marking a target failed. If a platform accepts a request and the response is lost, Peal marks it `unconfirmed` instead of resending automatically. Every write endpoint also accepts an `Idempotency-Key` header and guards against accidental duplicates within 23 hours.
- **Team workspaces and approvals:** Workspaces support 5 member roles, invitations, internal approval gates, external review links for people outside the workspace, password/Google/OpenID Connect sign-in, email and in-app notifications, a weekly digest, and a staff console with audit logging.
- **Unified analytics and inbox:** Polls post metrics every hour for 48 hours and then daily through day 30, with day-by-day comparisons and CSV export. Answer comments, Google Business Profile reviews, and opt-in direct messages as the connected account from one [inbox](https://docs.peal.social/peal-creative/engage/inbox).
- **Automations and ads:** Reply automatically to comments matching keywords (up to 25 replies per day per rule), post follow-up comments or reposts when a post reaches a like threshold, track [Meta and Google Ads](https://docs.peal.social/peal-creative/engage/ads) beside organic performance, and boost posts within owner-defined monthly spend ceilings.
- **Developer and agent ready:** Typed OpenAPI 3.1 API, zero-dependency TypeScript SDK, cross-platform CLI, remote MCP server with OAuth 2.1, Agent Skills plugin, verified n8n nodes, Standard Webhooks deliveries (8 retries over roughly 24 hours), and [partner embedding](https://docs.peal.social/peal-api/embedding) with connect links.

## Platforms

Every platform's character counting rules, media limits, and supported post formats are generated directly from code in the [2026 Platform Specs & Limits Reference](https://peal.social/platform-specs/), the [Platforms hub](https://peal.social/platforms/), and the [Platforms docs](https://docs.peal.social/peal-creative/channels/platforms).

### Social networks

| Network                 | Publish |      Analytics      | Inbox                                               |
| ----------------------- | :-----: | :-----------------: | --------------------------------------------------- |
| Mastodon                |    ✓    |          ✓          | Comments, direct messages                           |
| Bluesky                 |    ✓    |          ✓          | Comments, direct messages                           |
| LinkedIn profiles       |    ✓    |                     |                                                     |
| LinkedIn pages          |    ✓    |          ✓          | Comments (awaiting LinkedIn)                        |
| X                       |    ✓    | ✓ (operator opt-in) |                                                     |
| Threads                 |    ✓    |          ✓          |                                                     |
| Instagram               |    ✓    |          ✓          | Comments, messages, private replies (awaiting Meta) |
| Facebook Pages          |    ✓    |          ✓          | Comments, messages, private replies (awaiting Meta) |
| TikTok                  |    ✓    |          ✓          |                                                     |
| YouTube                 |    ✓    |          ✓          | Comments (awaiting Google)                          |
| Pinterest               |    ✓    |          ✓          |                                                     |
| Snapchat                |    ✓    |                     |                                                     |
| Google Business Profile |    ✓    |                     | Reviews (awaiting Google)                           |

> [!NOTE]
> Items marked "awaiting" are implemented in Peal and stay disabled until the platform approves the server's app (Meta App Review, Google verification/API access, or LinkedIn comment scopes). X bills per read, so X analytics remain off unless the server operator enables them. Direct messages stay off by default, must be enabled per channel by an owner or admin, and are retained for 30 days ([Inbox](https://docs.peal.social/peal-creative/engage/inbox), [Analytics](https://docs.peal.social/peal-creative/engage/analytics)).

### Chats

Chat channels accept posts and threads without reading metrics or replies back:

| Chat     | Connection                         | Threads                                | Media                                  | Edit and delete                   |
| -------- | ---------------------------------- | -------------------------------------- | -------------------------------------- | --------------------------------- |
| Discord  | Channel webhook                    | Sequential messages or one forum post  | Images and videos                      | Both                              |
| Telegram | Your own bot in a channel or group | Chained replies                        | Photos and MP4 videos, or a single GIF | Edit; delete within 48 hours      |
| Slack    | OAuth, one channel each            | Thread replies under the first message | Images (no video)                      | Both, subject to workspace policy |

### Websites

Websites accept articles with a title, formatted body, excerpt, tags, categories, and a featured image ([Websites and articles](https://docs.peal.social/peal-creative/channels/websites)):

| Website               | Connection                       | Max tags | Max categories | Publication modes              | Unpublish behavior |
| --------------------- | -------------------------------- | :------: | :------------: | ------------------------------ | ------------------ |
| Self-hosted WordPress | Site URL, user, and app password |    20    |       20       | Published, draft, or scheduled | Moves to trash     |
| WordPress.com         | WordPress.com OAuth              |    20    |       20       | Published, draft, or scheduled | Moves to trash     |
| DEV                   | API key                          |    4     |       -        | Published, draft, or scheduled | Reverts to draft   |
| Hashnode (Pro plan)   | Personal access token            |    15    |       -        | Published or draft             | Removes from site  |

### Ads

Ad accounts stay off until the server operator enables ads, and spending stays blocked until a workspace owner approves an account and sets its monthly ceiling ([Ads](https://docs.peal.social/peal-creative/engage/ads)):

| Network              | Synced data                                | Sync cadence  | Linked to organic posts             | Post boosts                                             |
| -------------------- | ------------------------------------------ | ------------- | ----------------------------------- | ------------------------------------------------------- |
| Meta (awaiting Meta) | Campaigns, ad sets, ads, daily metrics     | Hourly        | Yes, shown beside the promoted post | Facebook Pages and Instagram within the monthly ceiling |
| Google Ads           | Campaigns, daily cost, impressions, clicks | Every 6 hours | No                                  | Read-only (no mutations sent to Google)                 |

## Developer tools

| Surface                | Package / Endpoint                                                                    | Documentation                                               |
| ---------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| HTTP API (OpenAPI 3.1) | `https://app.peal.social/api/v1` ([`openapi.json`](https://peal.social/openapi.json)) | [API reference](https://docs.peal.social/reference)         |
| TypeScript SDK         | `npm install @peal-social/sdk`                                                        | [SDK docs](https://docs.peal.social/peal-api/sdks)          |
| Command line (`peal`)  | `@peal-social/cli` / `peal-social/tap/peal`                                           | [CLI docs](https://docs.peal.social/peal-api/cli)           |
| Remote MCP server      | `https://app.peal.social/api/mcp` (Streamable HTTP, OAuth 2.1)                        | [MCP docs](https://docs.peal.social/peal-api/mcp)           |
| Agent plugin & skill   | [`packages/peal-skills`](packages/peal-skills)                                        | [AI agents guide](https://peal.social/agents/)              |
| n8n community nodes    | `@peal-social/n8n-nodes-peal`                                                         | [n8n guide](https://docs.peal.social/peal-api/automations)  |
| Signed webhooks        | Standard Webhooks (HMAC-SHA256)                                                       | [Webhooks docs](https://docs.peal.social/peal-api/webhooks) |

### TypeScript SDK

```sh
npm install @peal-social/sdk
```

```ts
import { createPeal, postsCreate, socialAccountsList } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

const { data: accounts } = await socialAccountsList({
  client,
  throwOnError: true,
});
const active = accounts.items.find(({ status }) => status === "active");

if (active) {
  const { data: post } = await postsCreate({
    client,
    throwOnError: true,
    headers: { "idempotency-key": crypto.randomUUID() },
    body: {
      content: { parts: [{ text: "Hello from Peal!" }] },
      targets: [{ socialAccountId: active.id }],
      schedule: {
        type: "wallClock",
        date: "2027-01-15",
        time: "09:30",
        timeZone: "Europe/Paris",
      },
    },
  });

  console.log(post.id, post.status);
}
```

From other languages, call the REST API directly or generate a typed client from the [OpenAPI 3.1 specification](https://peal.social/openapi.json).

### CLI and AI agents

Install the `peal` CLI using any release channel:

```sh
# macOS / Linux install script
curl -fsSL https://cli.peal.social/install.sh | sh

# Homebrew
brew install peal-social/tap/peal

# npm (Node.js 22.19+)
npm install --global @peal-social/cli

# Container
docker run ghcr.io/peal-social/peal-cli --help
```

Connect an AI assistant via the hosted remote MCP server (`https://app.peal.social/api/mcp`) or install the official plugin and [Agent Skill](packages/peal-skills/skills/peal/SKILL.md):

```sh
# Claude Code plugin (installs the MCP server and skill together)
/plugin marketplace add peal-social/peal
/plugin install peal@peal

# Install the Agent Skill alone in any compatible agent
npx skills add peal-social/peal
```

> [!TIP]
> Grant `workspace:write` without `workspace:publish` so an agent can draft posts and update alt text while humans review and publish. Peal's MCP server curates its catalog per client (35 core tools for Claude, ChatGPT, Codex, and Cursor; 129 safe tools with `?provider=full`, Hermes, or OpenClaw) and keeps destructive operations, billing changes, and ad spend human-only.

## Self-hosting

### Quick start (Docker Compose)

Run Peal on any `amd64` or `arm64` Docker host (or import into Coolify, Dokploy, or Portainer) using the prebuilt multi-arch images on GHCR (`peal-api`, `peal-runner`, and `peal-web`), Postgres 18, and bundled SeaweedFS S3 storage:

```sh
curl -fsSLO https://raw.githubusercontent.com/peal-social/peal/main/packages/peal-docker/compose/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/peal-social/peal/main/packages/peal-docker/compose/.env.example -o .env
# Set PEAL_SECRET_KEY (openssl rand -hex 32) and PEAL_POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose up -d
```

Peal serves on port `3001` (`PEAL_PORT`) behind your own reverse proxy (Traefik, Caddy, Nginx Proxy Manager, or Cloudflare Tunnel) and requires no Redis or external broker. Back up `PEAL_SECRET_KEY` alongside Postgres so encrypted account tokens remain recoverable.

### Production IaC (Alchemy App stack)

Peal also deploys as the App stack, an [Alchemy](https://alchemy.run) stack that runs the API service, Effect Cluster runners, Postgres (with pgBackRest), optional OpenTelemetry collector, web app, and Caddy on a single-node Docker swarm over SSH.

**Prerequisites:**

- A Linux (`amd64`) server with Docker Engine in swarm mode reachable over SSH, and a domain pointing to it
- An S3-compatible object store for uploaded media (Postgres is deployed by the stack)
- An email transport: SMTP or Resend

Billing, captcha, AI writing assistant, ads, and telemetry remain disabled until configured.

```sh
git clone https://github.com/peal-social/peal.git
cd peal
bun install --frozen-lockfile

# Export stage settings (PEAL_STAGE_KIND=self-host, PUBLIC_URL, MAIL_FROM,
# PEAL_DOCKER_HOST, S3 and mail credentials), then plan and deploy:
cd packages/peal-stacks/stages/app
alchemy plan --stage <stage>
alchemy deploy --stage <stage>
```

Caddy serves Peal on `PUBLIC_URL` with an automatic Let's Encrypt certificate. See the [self-hosting guide](https://docs.peal.social/peal-api/self-hosting) and [environment variables reference](https://docs.peal.social/peal-api/self-hosting/environment-variables) for every option and platform app setup.

> [!IMPORTANT]
> The first deploy generates Peal's internal signing and encryption secrets and stores them in `packages/peal-stacks/stages/app/.alchemy/`. Back up that directory and keep a separate copy of `PEAL_BACKUP_CIPHER_PASS` so connected account tokens and encrypted data remain recoverable.

The optional browser video editor in [`packages/peal-web`](packages/peal-web) uses `@shotstack/schemas` and patches `@shotstack/shotstack-studio` under the [PolyForm Shield License 1.0.0](https://polyformproject.org/licenses/shield/1.0.0) (Required Notice: Copyright Shotstack Pty Ltd (https://shotstack.io)), rendering videos only through each workspace's own Shotstack account. [Licensing](#licensing) says how that licence and Peal's fit together.

## Local development

**Prerequisites:** Git, [Bun](https://bun.sh) (exact version in [`.bun-version`](.bun-version)), Node.js 26.13+, and Docker Engine 28+ (optional for in-memory mode).

### Quick start (in-memory, no Docker)

Run the API server in memory with fake external platforms alongside the web app:

```sh
bun install --frozen-lockfile

# Terminal 1: API & MCP server on http://localhost:8787
PUBLIC_URL=http://localhost:3001 bun nx run peal-server:dev

# Terminal 2: Web app on http://localhost:3001 (French under /fr)
bun nx run peal-web:dev
```

<details>
<summary><strong>Full local dev stack and verification commands</strong></summary>

Start Postgres 18, SeaweedFS (S3), Mailpit (SMTP), and `stripe-mock` on `127.0.0.1`:

```sh
bun nx run peal-stacks-dev:up
bun nx run peal-stacks-dev:down
```

Or deploy an isolated single-checkout App stack on a local Docker swarm:

```sh
docker swarm init
bun nx run peal-stacks-app:deploy
bun nx run peal-stacks-app:destroy
```

Run the workspace verification suite before opening a pull request:

```sh
bun run check
bun run typecheck
bun run test
bun run build
```

See [`.github/CONTRIBUTING.md`](.github/CONTRIBUTING.md) for architecture conventions, database migrations, end-to-end flows, and pull request rules.

</details>

## Pricing

Self-hosting Peal is free under the [GNU AGPL v3](#licensing) with every feature enabled and no account limits.

[Peal Cloud](https://app.peal.social) bills monthly in USD based on connected accounts per UTC day, with unlimited team members, workspaces, and scheduled posts on every band:

| Connected accounts | Monthly rate per account           |
| ------------------ | ---------------------------------- |
| Accounts 1-2       | Free ($0, no credit card required) |
| Accounts 3-10      | $4 / account / month               |
| Accounts 11-100    | $2 / account / month               |
| Accounts 101+      | $1 / account / month               |

See [peal.social/pricing](https://peal.social/pricing/) or [pricing.md](https://peal.social/pricing.md) for worked monthly examples and usage meters.

## Licensing

Peal is open source under the [GNU Affero General Public License, version 3](LICENSE.md) (`AGPL-3.0-only`). The packages you build your own software on are under permissive licences instead, so what you write with them stays under the licence you choose:

| Package                                                                                                   | Licence         | Text                                                             |
| --------------------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------------- |
| [`packages/peal-contract`](packages/peal-contract): the HTTP API contract and its OpenAPI document        | `Apache-2.0`    | [`LICENSE`](packages/peal-contract/LICENSE)                      |
| [`packages/peal-sdk`](packages/peal-sdk): the TypeScript SDK, `@peal-social/sdk`                          | `Apache-2.0`    | [`LICENSE`](packages/peal-sdk/LICENSE)                           |
| [`packages/peal-skills`](packages/peal-skills): the agent plugin and its skills                           | `Apache-2.0`    | [`LICENSE`](packages/peal-skills/LICENSE), and one in each skill |
| [`packages/peal-domain/shared`](packages/peal-domain/shared): the ids and rejections the contract imports | `Apache-2.0`    | [`LICENSE`](packages/peal-domain/shared/LICENSE)                 |
| [`packages/peal-n8n`](packages/peal-n8n): the n8n community nodes, `@peal-social/n8n-nodes-peal`          | `MIT`           | [`LICENSE.md`](packages/peal-n8n/LICENSE.md)                     |
| Everything else                                                                                           | `AGPL-3.0-only` | [`LICENSE.md`](LICENSE.md)                                       |

Everything else is the other domain models, the server, the web app, the CLI, the MCP server, the AI processes, the emails, the design system, the site, the docs, the blog, the stacks, the images and the tests. Every `package.json` names its package's licence, and the [`NOTICE`](NOTICE) says the same in full.

- **Self-hosting** stays free, with every feature. If you change Peal and let other people use your version over a network, the AGPL asks you to offer them the source of your version.
- **Commercial licence:** Peal, the copyright holder, also licenses the same code under commercial terms, for those the AGPL does not suit. Write to [hello@peal.social](mailto:hello@peal.social).
- **Video editor:** `@shotstack/shotstack-studio` is under the [PolyForm Shield License 1.0.0](https://polyformproject.org/licenses/shield/1.0.0), which the AGPL alone would not let you combine with Peal. The [`NOTICE`](NOTICE) grants that permission, under section 7 of the AGPL. Shotstack's licence still applies to its own code.
- **Other projects' code:** [`.repos/vendor`](.repos/vendor) holds the sources of projects Peal builds on, to be read, and [`patches`](patches) changes to their packages. Each stays under its own licence.
- **Name and logos:** the name Peal and its logos belong to Peal. No licence here grants a right to use them, beyond saying where the code comes from.
- **Earlier versions:** what was published under the Apache License 2.0 before this change stays under it.

## Resources

- **Product & docs:** [Website](https://peal.social) • [Documentation](https://docs.peal.social) • [API reference](https://docs.peal.social/reference) • [Self-hosting guide](https://docs.peal.social/peal-api/self-hosting) • [2026 Platform Specs & Limits](https://peal.social/platform-specs/)
- **Developer & agent hubs:** [Social Media API](https://peal.social/social-media-api/) • [Scheduling API](https://peal.social/scheduling-api/) • [Unified Inbox API](https://peal.social/unified-inbox-api/) • [AI Agents & MCP](https://peal.social/agents/) • [n8n Nodes](https://peal.social/n8n/)
- **Machine-readable endpoints:** [`llms.txt`](https://peal.social/llms.txt) • [`openapi.json`](https://peal.social/openapi.json) • [API Catalog (`/.well-known/api-catalog`)](https://peal.social/.well-known/api-catalog)
- **Community & support:** [Discord](https://discord.gg/VBZ5pPT9ss) • [Feedback & feature requests](https://github.com/peal-social/peal/discussions/categories/feedback) • [Q&A](https://github.com/peal-social/peal/discussions/categories/q-a) • [Roadmap](https://github.com/orgs/peal-social/projects/1) • [Issues](https://github.com/peal-social/peal/issues) • [Status](https://status.peal.social)
- **Project policies:** [Contributing guide](.github/CONTRIBUTING.md) • [Security policy](SECURITY.md) • [Releases](https://github.com/peal-social/peal/releases)
