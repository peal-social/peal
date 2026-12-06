# Peal's plugin and agent skills

This package is Peal's plugin for AI assistants and coding agents. It holds
Peal Cloud's MCP server (`https://app.peal.social/api/mcp`, which signs in
with OAuth) and the agent skills, in one folder that each client reads in
its own format.

- [`skills/peal/`](skills/peal/SKILL.md) teaches an agent to use Peal safely, through the
  HTTP API, the `peal` command line and the MCP tools: using a workspace
  API key or signing in, drafting, scheduling and publishing posts, reading how they went, and
  handling errors and rate limits. Its skills follow the
  [Agent Skills](https://agentskills.io) format.

## Install

| Client                     | How                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                | `/plugin install peal --marketplace peal-social/peal`                                                                                                                                                                                                                                                                |
| Hermes Agent               | `hermes mcp add peal --url https://app.peal.social/api/mcp --auth oauth`, then `hermes plugins install peal-social/peal/packages/peal-skills` and `hermes plugins enable peal`; add `trust: untrusted` to `mcp_servers.peal` in `~/.hermes/config.yaml` ([the docs](https://docs.peal.social/developers/mcp#plugin)) |
| The skill alone, any agent | `npx skills add peal-social/peal`, or copy `skills/peal/` to where your agent reads skills                                                                                                                                                                                                                           |
| Any other MCP client       | Add the remote server `https://app.peal.social/api/mcp` ([Connect an MCP client](https://docs.peal.social/developers/mcp))                                                                                                                                                                                           |

Peal's site also serves the skill for discovery, at
`https://peal.social/.well-known/agent-skills/index.json`, alongside the
[AI Agents guide](https://peal.social/agents/), [MCP overview](https://peal.social/mcp/),
[2026 Platform Specs](https://peal.social/platform-specs/), and
[`llms.txt`](https://peal.social/llms.txt).

## What each client reads

| Files                                     | Format                                           | Read by                                                                                |
| ----------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `plugin.json`, `mcp.json`                 | [Agent Plugins](https://agent-plugins.org) 1.0.0 | ChatGPT and Codex (settings under `extensions.com.openai`), Hermes Agent, Cursor       |
| `.claude-plugin/plugin.json`, `.mcp.json` | Claude's plugins                                 | Claude Code, claude.ai, Claude's desktop app and Cowork; OpenClaw takes it as a bundle |
| `.cursor-plugin/plugin.json`              | Cursor's plugins                                 | Cursor                                                                                 |
| `skills/`                                 | Agent Skills                                     | every client above, and the `skills` command line                                      |
| `assets/logo.svg`                         |                                                  | the listings' logo                                                                     |

The repository's root holds the marketplaces that point at this folder:
`.claude-plugin/marketplace.json` for Claude Code and
`.cursor-plugin/marketplace.json` for Cursor.

## Privacy

The plugin connects to Peal Cloud, whose
[privacy policy](https://peal.social/privacy) and
[terms](https://peal.social/terms) apply. It acts in the one workspace you
pick when you sign in, with what you allow on Peal's consent page.

## Licence

The plugin and the skills are under the Apache License 2.0, like the rest
of the repository: each skill has its own `LICENSE`, so anyone may install,
change and share them.

## Keeping them true

`bun nx run peal-skills:test` ([`test/skill.test.ts`](test/skill.test.ts))
checks every `peal` command and flag, every curl call, every error code
and every MCP tool a skill names against the command line's help
(`peal-cli/out/help.txt`), the API's document
(`peal-contract/out/openapi.json`) and the server's tools
(`peal-mcp/out/tools.json`), and that the manifests say the same thing
and connect to one endpoint. Change a skill with the command, the endpoint
or the tool it names.
