<p align="center">
  <a href="https://peal.social">
    <img src=".github/logo/peal-cube.svg" alt="Peal" width="160" height="160" />
  </a>
</p>

<h1 align="center">Peal</h1>

<p align="center">
  Schedule social posts with your team.<br />
  Peal is open source, so you can also run it yourself.
</p>

<p align="center">
  <a href="https://peal.social"><strong>Website</strong></a> ·
  <a href="https://peal.social/pricing/"><strong>Pricing</strong></a> ·
  <a href="https://peal.social/platforms/"><strong>Platforms</strong></a> ·
  <a href="https://peal.social/platform-specs/"><strong>2026 Specs & Limits</strong></a> ·
  <a href="https://peal.social/agents/"><strong>AI Agents & MCP</strong></a> ·
  <a href="https://docs.peal.social"><strong>Docs</strong></a> ·
  <a href="https://docs.peal.social/reference"><strong>API reference</strong></a> ·
  <a href="https://docs.peal.social/self-hosting"><strong>Self-hosting</strong></a> ·
  <a href="https://peal.social/llms.txt"><strong>llms.txt</strong></a> ·
  <a href="https://status.peal.social"><strong>Status</strong></a> ·
  <a href="https://discord.gg/VBZ5pPT9ss"><strong>Discord</strong></a>
</p>

<p align="center">
  <a href="https://github.com/peal-social/peal/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Licence: Apache-2.0" /></a>
  <a href="https://www.npmjs.com/package/@peal-social/sdk"><img src="https://img.shields.io/npm/v/@peal-social/sdk?label=@peal-social/sdk" alt="@peal-social/sdk on npm" /></a>
</p>

> [!WARNING]
> Peal is being built in the open and hasn't been released yet. The hosted
> service at [app.peal.social](https://app.peal.social) is an early preview.
> There are no published images yet, so a server of your own builds them from
> source.

## What's Peal?

You write a post once, and Peal sends it to the channels you pick at the time
you set, in your time zone. Each platform's counts come back to Peal, so you
can see what worked without opening every app. You can work in it with your
team, or through the API, the command line or an AI agent.

Here's what it does today:

- **One post, many channels.** You write the text once and change it on the
  channels that need something different. The composer counts each
  platform's limit as you type. A post can be a thread, and carry images,
  videos, PDF documents and alt text.
- **No duplicate posts.** When a platform doesn't answer, Peal tries again
  after 1, 5, 15, 60 and 60 minutes, then marks the post failed there. When a
  platform takes a post and its answer is lost, Peal marks it to check and
  asks you to look, because a second attempt could post it twice.
- **A team in each workspace.** Members have one of 5 roles, and posts can
  wait for an approval before they go out. People outside the workspace
  review a post through a link.
- **Results in one place.** Peal reads each post's counts every hour for its
  first 48 hours, then every day until it's 30 days old. You can compare
  channels day by day and export the figures.
- **Rules that act for you.** A comment rule answers the comments that hold
  one of your keywords, 25 times a day at most. A follow-up comments under
  your own post, or reposts it, once it has the likes you set.
- **Built to build on.** There's a typed OpenAPI 3.1 [HTTP API](https://peal.social/social-media-api/) with an official TypeScript SDK ([`@peal-social/sdk`](https://peal.social/sdk/)), a [command line](https://peal.social/cli/) (`@peal-social/cli`), a remote [MCP server](https://peal.social/mcp/) (`https://app.peal.social/api/mcp`), verified [n8n community nodes](https://peal.social/n8n/) (`@peal-social/n8n-nodes-peal`), an [agent skill](https://peal.social/agents/), and signed webhooks.
- **Yours to run.** A server of your own needs Postgres and an S3-compatible
  store. Billing, captcha, AI and telemetry stay off until you set them up.
- **Or ours.** Peal Cloud is usage-based per connected account per UTC day in USD:
  your first 2 connected accounts are free (no credit card), then $4/mo (accounts
  3–10), $2/mo (accounts 11–100), and $1/mo (accounts 101+). Team members,
  workspaces, and scheduled posts are unlimited on every tier. See the
  [pricing page](https://peal.social/pricing/) or [pricing.md](https://peal.social/pricing.md)
  for worked monthly examples.

## Platforms

Peal posts to 12 social networks and 3 chats, publishes articles to 4 kinds
of website, and connects ad accounts. Each platform's verified limits,
character counting engine, and media rules are generated from code in the
[2026 Platform Specs & API Limits Reference](https://peal.social/platform-specs/),
the [Platforms hub](https://peal.social/platforms/), and the docs'
[Platforms](https://docs.peal.social/platforms) page.

### Social networks

Every network takes posts, and most give their counts back. The Inbox column
says what Peal reads there and what you can answer:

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

"Awaiting" means the feature is built but stays off until the platform has
reviewed the server's app. For Facebook and Instagram that's Meta's App
Review. YouTube needs Google's verification, Google Business Profile needs
Google's API access, and LinkedIn pages need LinkedIn's comment scopes. X
bills every read, so its counts stay off unless whoever runs the server
turns them on.

Direct messages are private, so Peal reads none until whoever runs the server
turns them on. An owner or an admin then turns them on one channel at a time,
and Peal keeps each message for 30 days. The
[Inbox](https://docs.peal.social/guides/engage/inbox) page has the details,
and [Analytics](https://docs.peal.social/guides/engage/analytics) lists the
counts each network gives.

### Chats

A chat takes posts, but Peal reads nothing back from it, so there are no
counts and no inbox. Here's how each one takes a post:

| Chat     | Connects with                         | A thread's parts                        | Media                                   | Edit and delete                                      |
| -------- | ------------------------------------- | --------------------------------------- | --------------------------------------- | ---------------------------------------------------- |
| Discord  | A channel's webhook                   | Messages in a row, or one forum post    | Images and videos                       | Both                                                 |
| Telegram | Your own bot, in a channel or a group | Replies, each to the part before        | Photos and MP4 videos, or one GIF alone | Edit, and delete within 48 hours of sending          |
| Slack    | Signing in to Slack, one channel each | Replies in the thread of the first part | Images, no video                        | Both, unless the workspace stops edits after a while |

### Websites

A website takes articles rather than posts. An article has a title, a
formatted body, an excerpt, tags, categories and a featured image. Here's
what each kind of site takes:

| Website                      | Connects with                           | Tags, at most | Categories, at most | On the site                      | Unpublish                    |
| ---------------------------- | --------------------------------------- | :-----------: | :-----------------: | -------------------------------- | ---------------------------- |
| A WordPress site of your own | Its address, a user and an app password |      20       |         20          | Published, a draft, or scheduled | Moves it to the site's trash |
| WordPress.com                | Signing in to WordPress.com             |      20       |         20          | Published, a draft, or scheduled | Moves it to the site's trash |
| DEV                          | An API key                              |       4       |          –          | Published, a draft, or scheduled | Turns it back into a draft   |
| Hashnode, on its Pro plan    | A personal access token                 |      15       |          –          | Published or a draft             | Removes it from the site     |

Peal never sends an article twice. When a site's answer is lost and Peal
can't find the article there by its title, it marks the article to check,
and you look on the site before sending it again
([Websites and articles](https://docs.peal.social/guides/channels/websites)).

### Ads

Ad accounts connect next to your channels. They stay off until whoever runs
the server turns ads on, and nothing spends until an owner lets an account
spend and sets its monthly ceiling. Here's what Peal does on each network:

| Network              | What Peal reads                                             | How often     | Next to your posts                       | Boost a post                                                          |
| -------------------- | ----------------------------------------------------------- | ------------- | ---------------------------------------- | --------------------------------------------------------------------- |
| Meta (awaiting Meta) | Campaigns, ad sets, ads and each ad's numbers by day        | Every hour    | Yes, on the page of the post it promotes | On a Facebook Page or Instagram, within the account's monthly ceiling |
| Google Ads           | Campaigns and each one's daily cost, impressions and clicks | Every 6 hours | No, its numbers stand on their own       | No, Peal changes nothing at Google                                    |

Meta has to grant the server's app its App Review before Peal can read or
spend on anyone else's ad account. The
[Ads](https://docs.peal.social/guides/engage/ads) page has the rest.

## Features

Here's the rest of what you can do, grouped by the job it helps with:

<table>
<tr>
<td width="50%" valign="top">

**Compose and schedule**

- Drafts, a calendar you drag posts on, and a media library you can search
- Text, media and options of its own on each channel, threads and alt text
- A writing assistant, on Anthropic's models or any OpenAI-compatible one
- Every attempt on every channel, with **Post again** where one failed

</td>
<td width="50%" valign="top">

**Collaborate**

- Workspaces with members, 5 roles and invitations
- Review links, where people outside the workspace comment and approve
- Notifications in the app and by email, and a weekly digest
- Sign-in with a password or Google, and your own [OpenID Connect provider](https://docs.peal.social/self-hosting/single-sign-on) on a server you run
- A staff console with an audit log, for whoever runs the server

</td>
</tr>
<tr>
<td width="50%" valign="top">

**Measure and engage**

- Each post's and account's counts by channel and day, against the days before
- The best posts, each post's counts over time, and CSV exports
- An [inbox](https://docs.peal.social/guides/engage/inbox) for comments, reviews and direct messages, answered as the connected account
- Meta [ads](https://docs.peal.social/guides/engage/ads) next to the posts they promote, boosts within a monthly ceiling, and Google Ads campaigns

</td>
<td width="50%" valign="top">

**Automate and integrate**

- [Comment rules](https://docs.peal.social/guides/engage/inbox#comment-rules) that answer keywords, and [follow-ups](https://docs.peal.social/guides/posts/queues#follow-ups) that act once a post has enough likes
- An [HTTP API](https://docs.peal.social/developers) with workspace API keys and OAuth
- [Webhooks](https://docs.peal.social/developers/webhooks) signed as Standard Webhooks says, with 8 attempts over about a day
- The [`peal` command line](https://docs.peal.social/developers/cli) and an [MCP endpoint](https://docs.peal.social/developers/mcp)
- [Embedding](https://docs.peal.social/developers/embedding) with partner accounts and connect links

</td>
</tr>
</table>

## Official Peal SDK

The TypeScript SDK is generated from the API contract and published on npm
as [`@peal-social/sdk`](https://www.npmjs.com/package/@peal-social/sdk),
with provenance. It's under Apache-2.0, like the rest of the repository.
From another language, call the API over HTTP or generate a client from
its [OpenAPI document](https://docs.peal.social/developers/sdks).

<p align="center">
  <a href="packages/peal-sdk"><img src="https://img.shields.io/badge/TypeScript-%40peal--social%2Fsdk-3178C6?style=for-the-badge&logo=typescript&logoColor=white" height="32" alt="TypeScript / JavaScript" /></a>
</p>

```sh
npm install @peal-social/sdk
```

Here's the client asking the API which workspace your key acts in:

```ts
import { createPeal, workspaceGet } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });
const { data: workspace } = await workspaceGet({ client, throwOnError: true });
```

AI agents can work in a workspace through the
[MCP endpoint](https://docs.peal.social/developers/mcp), the
[`peal` command line](https://docs.peal.social/developers/cli) or the
[agent skill](packages/peal-skills/skills/peal/SKILL.md), which [Peal's plugin](packages/peal-skills) installs with the MCP server in one step. The workspace
decides whether an agent only drafts posts for a person to review, or
publishes them.

## Self-hosting

Peal runs as the App stack, an [Alchemy](https://alchemy.run) stack that
deploys the server, its Postgres, its telemetry and the web app on a one-node
Docker swarm, from your machine to your server over SSH. You'll need:

- a server with Docker Engine in swarm mode, reachable over SSH, and a domain
  pointing at it;
- an S3-compatible store (the stack brings Postgres);
- a way to send email: SMTP or Resend.

Billing, captcha, the writing assistant, ads and telemetry stay off until you
set them up. Until then nothing is limited, and nothing is sent to those
services.

Clone the repository, export the stage's settings (`PEAL_STAGE_KIND=self-host`,
`PUBLIC_URL`, `MAIL_FROM`, `PEAL_DOCKER_HOST`, the store's and the mail's),
then plan and deploy your stage:

```sh
git clone https://github.com/peal-social/peal.git && cd peal && bun install --frozen-lockfile
cd packages/peal-stacks/app
alchemy plan --stage <stage>     # read what it would change
alchemy deploy --stage <stage>
```

Caddy then serves Peal on your domain, with a Let's Encrypt certificate. The
[self-hosting guide](https://docs.peal.social/self-hosting) explains each
service and how to connect each platform.
[Environment variables](https://docs.peal.social/self-hosting/environment-variables)
lists every setting.

## Resources

Here's where to read more, ask for help or report a problem:

- [Website](https://peal.social) · [Pricing](https://peal.social/pricing/) · [2026 Platform Specs & Limits](https://peal.social/platform-specs/)
- [Social Media API](https://peal.social/social-media-api/) · [Scheduling API](https://peal.social/scheduling-api/) · [Unified Inbox API](https://peal.social/unified-inbox-api/) · [AI Agents & MCP](https://peal.social/agents/) · [n8n Nodes](https://peal.social/n8n/)
- [Machine-readable index (`llms.txt`)](https://peal.social/llms.txt) · [API Catalog (`/.well-known/api-catalog`)](https://peal.social/.well-known/api-catalog) · [OpenAPI 3.1 (`openapi.json`)](https://peal.social/openapi.json)
- [Documentation](https://docs.peal.social)
- [Feedback](https://github.com/peal-social/peal/discussions/categories/feedback)
  (ask for a feature or a platform, and upvote the ones you want)
- [Roadmap](https://github.com/orgs/peal-social/projects/1) (Backlog, To do,
  In progress, Done)
- [Changelog](https://github.com/peal-social/peal/releases) (what shipped, with
  a [feed](https://github.com/peal-social/peal/releases.atom))
- [API reference](https://docs.peal.social/reference)
- [Self-hosting guide](https://docs.peal.social/self-hosting)
- [Discord](https://discord.gg/VBZ5pPT9ss) (chat with the team and other
  users)
- [Q&A](https://github.com/peal-social/peal/discussions/categories/q-a)
  (questions)
- [Bug tracker](https://github.com/peal-social/peal/issues) (bugs and
  platform quirks)
- [Contributing](.github/CONTRIBUTING.md) (developing Peal, running it from
  source)
- [Security policy](SECURITY.md) (report a vulnerability privately)
- [Status](https://status.peal.social)
- [Code](https://github.com/peal-social/peal)

## Licensing

Peal is open source under the [Apache License 2.0](LICENSE.md), with a
[`NOTICE`](NOTICE) naming Peal as its copyright holder. Every part of the
repository is under it: the server, the web app, the API contract, the SDKs
on `main`, and the plugin and skill. You can use, change, self-host and
share it for anything, as the licence says. A folder that is installed or
copied on its own, such as [`peal-contract`](packages/peal-contract) and
[`peal-skills`](packages/peal-skills), carries its own copy of the
`LICENSE` and a `NOTICE`.

One package is under another licence: the n8n node,
[`packages/peal-n8n`](packages/peal-n8n) (`@peal-social/n8n-nodes-peal` on
npm), is under the [MIT licence](packages/peal-n8n/LICENSE.md), as n8n asks
of the community nodes it verifies.

The web app's video editor runs on Shotstack's Studio SDK
(`@shotstack/shotstack-studio`), which is not Peal's and comes under its
own licence, the
[PolyForm Shield License 1.0.0](https://polyformproject.org/licenses/shield/1.0.0).
Required Notice: Copyright Shotstack Pty Ltd (https://shotstack.io). Peal
changes it through `patches/` so it fetches its fonts and WebAssembly from
the page's own origin. Its terms allow any use but providing a product that
competes with Shotstack's, and a self-hoster who runs the editor takes them
on too. The editor renders every video through the workspace's own Shotstack
account, never in the browser.

Each `package.json` names its licence: `Apache-2.0`, or `MIT` for the n8n
node.
