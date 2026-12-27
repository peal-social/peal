<p align="center">
  <img src=".github/logo/peal-mark.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">Turn agents into marketers</h1>

<p align="center">
  Peal is the modern marketing infrastructure for teams and agents.
</p>

<p align="center">
  <a href="https://app.peal.social/onboarding/welcome">Start for free</a> ·
  <a href="https://peal.social/docs/">Docs</a> ·
  <a href="https://peal.social/pricing/">Pricing</a> ·
  <a href="https://discord.gg/VBZ5pPT9ss">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/peal-social/peal/releases"><img src="https://img.shields.io/github/v/release/peal-social/peal" alt="Latest release" /></a>
  <a href="https://github.com/peal-social/peal/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/site/public/docs/screenshots/calendar-dark.webp" />
    <img src="packages/site/public/docs/screenshots/calendar-light.webp" alt="A week of posts in Peal's calendar" width="860" />
  </picture>
</p>

Schedule posts, get them approved, and manage ads in one place. Do it yourself in the app, hand the work to an AI agent, or build it into your own product. Peal is open source, so you can use our cloud or your own server.

## What you can do

- **Publish to eight networks from one draft:** LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky. Peal checks each network's rules while you write.
- **Manage Meta Ads and Google Ads:** read your results and propose changes. Nothing changes until a workspace owner approves it, within the spending limits they set.
- **Put your agent to work:** connect Claude, Cursor, Codex, or any app that supports MCP.
- **Get sign-off from clients:** send a review link that opens on a phone, with no account needed.
- **See how your posts did:** follow impressions, engagements, and video views, including for posts you published elsewhere.

## Get started

1. [Create a workspace](https://app.peal.social/onboarding/welcome). It's free for up to three connected accounts.
2. Go to **Settings > Connections** and add an account.
3. Press `C` to write a post, pick a time, and select **Schedule**.

The [quickstart](https://peal.social/docs/quickstart/) walks you through it. On Peal Cloud, posting to X needs a paid plan or your own X app.

## Connect your agent

In Claude Code, run:

```sh
claude mcp add --transport http peal https://api.peal.social/api/mcp
```

Then run `/mcp`, sign in to Peal, and choose the workspace your agent can use. Now ask for something:

> Draft a LinkedIn post in Peal about our winter menu. Keep it under 600 characters and don't schedule it.

The draft is waiting for you in **Publish**. The [MCP guide](https://peal.social/docs/mcp/) has the steps for Claude Desktop, Cursor, Codex, VS Code, and more.

You decide [how much your agent can do](https://peal.social/docs/agents/permissions/). It can never approve ad spend, change your plan, or delete your workspace.

## Build with Peal

Create a key in **Settings > API Keys**, set it as `PEAL_API_KEY`, and install the TypeScript SDK:

```sh
npm install @peal-social/sdk@alpha
```

This saves a draft:

```ts
import { PealClient } from "@peal-social/sdk";

const peal = new PealClient();

await peal.posts.create({
  input: {
    workspaceId: "ws_northstar",
    postId: "post_winter_menu",
    idempotencyKey: "winter_menu",
    parts: [{ text: "Our winter blend is back.", mediaIds: [] }],
    targets: [
      {
        targetId: "tgt_linkedin",
        platform: "linkedin",
        socialAccountId: "conn_li_northstar",
      },
    ],
  },
});
```

The [API quickstart](https://peal.social/docs/api-quickstart/) shows where to find your own IDs and how to schedule the post. Prefer something else?

- [Python SDK](https://peal.social/docs/developers/python/)
- [Command line](https://peal.social/docs/developers/cli/): `npm install -g @peal-social/cli`
- [n8n node](https://peal.social/docs/developers/n8n/)
- [Webhooks](https://peal.social/docs/developers/webhooks/)
- [API reference](https://peal.social/docs/api-reference/) and [OpenAPI file](https://api.peal.social/openapi.json)

## Run it on your own server

You need Docker with Docker Compose, a domain with HTTPS, and a [Resend](https://resend.com) key for confirmation emails (or a GitHub or Google app for sign-in).

1. Get the code:

   ```sh
   git clone https://github.com/peal-social/peal.git
   cd peal
   ```

2. Create your `.env` file with [the block in `SELF_HOST.md`](SELF_HOST.md#60-second-quickstart). It generates your secrets. Keep a copy somewhere safe.
3. Start Peal, then point your domain at port `3001`:

   ```sh
   ./update.sh
   ```

That's two containers, Peal and PostgreSQL, with no limit on accounts or teammates. Next, [register an app with each network](https://peal.social/docs/self-hosting/platform-apps/) and [set up storage for images and video](https://peal.social/docs/self-hosting/operate/#store-media).

## Built with

- [TypeScript](https://www.typescriptlang.org): language
- [Bun](https://bun.sh): runtime and packages
- [Effect](https://effect.website): server and web app
- [Alchemy](https://alchemy.run): domain model and infrastructure
- [PostgreSQL](https://www.postgresql.org): database
- [Drizzle](https://orm.drizzle.team): database schema
- [Better Auth](https://www.better-auth.com): sign-in
- [Vite](https://vite.dev): web app builds
- [Astro](https://astro.build): website and docs
- [Tailwind CSS](https://tailwindcss.com): styling

## Find your way around

| Folder                               | What's in it                                          |
| ------------------------------------ | ----------------------------------------------------- |
| [`packages/app`](packages/app)       | The web app                                           |
| [`packages/server`](packages/server) | The API, MCP server, sign-in, and network connections |
| [`packages/domain`](packages/domain) | How posts, reviews, and ads work, and who can do what |
| [`packages/shared`](packages/shared) | Network limits, prices, and roles used everywhere     |
| [`packages/site`](packages/site)     | [peal.social](https://peal.social) and its docs       |
| [`packages/cli`](packages/cli)       | The `peal` command line                               |
| [`packages/skills`](packages/skills) | The skill and plugins that teach agents to use Peal   |
| [`packages/sdk`](packages/sdk)       | The OpenAPI file and settings that generate our SDKs  |
| [`packages/ui`](packages/ui)         | Colors, icons, and components                         |
| [`packages/emails`](packages/emails) | The emails Peal sends                                 |
| [`packages/stacks`](packages/stacks) | Peal Cloud's infrastructure, as code                  |
| [`packages/e2e`](packages/e2e)       | Tests that run the whole product                      |
| [`packages/oxlint`](packages/oxlint) | Our own lint rules                                    |
| [`packages/utils`](packages/utils)   | Scripts that check the repository and generate docs   |

## Contributing

Bug reports, docs fixes, and code are all welcome. The [contributing guide](.github/CONTRIBUTING.md) gets you set up, and [`DEVELOPMENT.md`](.github/DEVELOPMENT.md) explains the tools and tests.

- **Ask a question** in [Discussions](https://github.com/peal-social/peal/discussions) or on [Discord](https://discord.gg/VBZ5pPT9ss).
- **Report a bug** in [Issues](https://github.com/peal-social/peal/issues/new/choose).
- **See what's next** on the [roadmap](https://github.com/orgs/peal-social/projects/1), and what's new in the [changelog](https://peal.social/changelog/).
- **Check for an outage** on the [status page](https://status.peal.social).

## Security

Found a vulnerability? [Report it privately](https://github.com/peal-social/peal/security/advisories/new) or email [security@peal.social](mailto:security@peal.social), and please don't open a public issue. [`SECURITY.md`](SECURITY.md) says what to include.

## Licensing

You can self-host Peal for free, including at work. If you change the code and let others use your version over a network, you have to share your changes with them.

| Part                                                                                                                               | License                               |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Everything here, except the parts below                                                                                            | [AGPL-3.0-only](LICENSE)              |
| [`packages/shared`](packages/shared)                                                                                               | [Apache-2.0](packages/shared/LICENSE) |
| [`packages/skills`](packages/skills)                                                                                               | [Apache-2.0](packages/skills/LICENSE) |
| [TypeScript](https://github.com/peal-social/peal-typescript-sdk) and [Python](https://github.com/peal-social/peal-python-sdk) SDKs | Apache-2.0                            |

[`NOTICE`](NOTICE) lists the third-party code we include. For a commercial license, write to [hello@peal.social](mailto:hello@peal.social).
