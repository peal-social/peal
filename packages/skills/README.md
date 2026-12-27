<img src="https://raw.githubusercontent.com/peal-social/peal/main/.github/logo/peal-mark.svg" alt="Peal" width="48" height="48" />

# Peal skill and plugins

Teach Claude Code, Codex, Cursor, and other AI agents to use [Peal](https://peal.social), so you spend less time explaining. Your agent can draft and schedule posts on eight social networks, share them for review, read your results, and propose changes to Meta Ads and Google Ads.

There are two parts:

- **The skill** is a set of instructions your agent reads: how Peal works, what each network accepts, and when to stop and ask you.
- **Peal's MCP server** gives your agent 18 tools to read and change things in your workspace.

The plugins for Claude Code, Codex, and Cursor install both. You need a [Peal account](https://app.peal.social/onboarding/welcome), and the Free plan is enough.

## Install

### Claude Code

```sh
claude plugin marketplace add peal-social/peal
claude plugin install peal@peal
```

Start Claude Code, run `/mcp`, and choose the Peal server to sign in.

### Codex

```sh
codex plugin marketplace add peal-social/peal
codex plugin add peal@peal
codex mcp login peal
```

### Cursor

1. Open **Customize** in the sidebar and choose **From GitHub Repository**.
2. Enter `https://github.com/peal-social/peal`.
3. Select **Install** on the Peal plugin, then sign in to Peal when Cursor asks.

### VS Code, OpenCode, and other agents

Run this in your project to add the skill:

```sh
npx skills add peal-social/peal --skill peal
```

It puts the files where your agents look for them. Add `-g` to install the skill for all your projects. Then [connect the MCP server](https://peal.social/docs/mcp/) in your app.

### By hand

Copy the whole [`skills/peal`](https://github.com/peal-social/peal/tree/main/packages/skills/skills/peal) folder into [the folder where your agent keeps its skills](https://peal.social/docs/agents/skill/). Then [connect the MCP server](https://peal.social/docs/mcp/).

### If you host Peal yourself

The plugins connect to Peal Cloud. Install only the skill with the `npx skills` command, and connect your agent to your own address followed by `/api/mcp`.

## Try it

When you sign in, you choose the one workspace your agent can use. Start with a question:

> Which social accounts are connected in Peal, and what's scheduled this week?

Then ask for a draft:

> Draft a LinkedIn post in Peal about our winter menu. Keep it under 600 characters and don't schedule it.

Open **Publish** in Peal and the draft is there, ready to edit.

## What your agent can do

| Area    | It can                                                                    | It can't                                                                   |
| ------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Posts   | Draft, edit, schedule, and cancel posts, upload media, and set your queue | Approve a post                                                             |
| Reviews | Send a post to your team, or create a review link for a client            | Answer a review for someone                                                |
| Ads     | Read results, and propose a change with a reason                          | Approve, reject, or undo a change, or raise a spending limit               |
| Account | See teammates, connected accounts, and your plan's limits                 | Invite people, connect accounts, cancel your plan, or delete the workspace |

YouTube posts and TikTok direct posts need a person's approval before an agent can schedule them. Peal checks all of this on its server, whatever the agent was told.

Want an agent that drafts but never publishes? [Connect it with a restricted API key](https://peal.social/docs/agents/permissions/#choose-what-it-can-do). You can also see [what each of the 18 tools does](https://peal.social/docs/agents/tools/).

## What's inside

The skill is one file, [`SKILL.md`](https://github.com/peal-social/peal/blob/main/packages/skills/skills/peal/SKILL.md), and four guides your agent opens when it needs them:

- [Publishing rules](https://github.com/peal-social/peal/blob/main/packages/skills/skills/peal/references/publishing-rules.md) for each network
- [Customer accounts and file uploads](https://github.com/peal-social/peal/blob/main/packages/skills/skills/peal/references/connect-and-media.md)
- [Ad changes and approvals](https://github.com/peal-social/peal/blob/main/packages/skills/skills/peal/references/ads-safety.md)
- [Results and webhooks](https://github.com/peal-social/peal/blob/main/packages/skills/skills/peal/references/analytics-delta.md)

The plugins add the MCP server at `https://api.peal.social/api/mcp`.

## Links

- [Connect your agent](https://peal.social/docs/agent-quickstart/) and [MCP setup for every app](https://peal.social/docs/mcp/)
- [Report a bug](https://github.com/peal-social/peal/issues/new/choose) or [ask on Discord](https://discord.gg/VBZ5pPT9ss)
- [Contributing guide](https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md) and [source code](https://github.com/peal-social/peal/tree/main/packages/skills)
- [Report a security problem](https://github.com/peal-social/peal/blob/main/SECURITY.md) privately

## License

[Apache-2.0](https://github.com/peal-social/peal/blob/main/packages/skills/LICENSE), so you can adapt the skill and use it in your own products.
