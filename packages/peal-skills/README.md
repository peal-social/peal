# Peal's plugin and agent skills

This package is Peal's plugin for AI assistants and coding agents. It holds
Peal Cloud's MCP server (`https://app.peal.social/api/mcp`, which signs in
with OAuth 2.1) and the agent skill, in one folder that each client reads in
its own format.

- [`skills/peal/`](skills/peal/SKILL.md) teaches an agent to use Peal safely,
  through the MCP tools, the HTTP API, or the optional developer CLI: signing
  in with OAuth or an API key, listing connected channels, drafting,
  validating, scheduling and publishing posts, reading analytics, and
  handling errors and rate limits. It follows the
  [Agent Skills](https://agentskills.io) specification.

## Install

| Client                      | How                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                 | `/plugin marketplace add peal-social/peal` then `/plugin install peal@peal`                                                                                                             |
| Claude (claude.ai / Cowork) | Add Peal from the Claude Directory or connect the remote MCP endpoint `https://app.peal.social/api/mcp`                                                                                 |
| ChatGPT / Codex             | Install Peal from the directory / Codex plugin marketplace (`.codex-plugin/plugin.json` or `plugin.json`)                                                                               |
| Cursor                      | Install from the Peal marketplace (`.cursor-plugin/marketplace.json`) or add remote server `https://app.peal.social/api/mcp`                                                            |
| Hermes Agent                | `hermes mcp add peal --url "https://app.peal.social/api/mcp?provider=hermes" --auth oauth` (set `trust: untrusted` in `~/.hermes/config.yaml` per `extensions.com.nousresearch.hermes`) |
| OpenClaw                    | Add remote server `https://app.peal.social/api/mcp?provider=openclaw` (or install `.claude-plugin/` as a bundle)                                                                        |
| The skill alone, any agent  | `npx skills add peal-social/peal`, or copy `skills/peal/` to where your agent reads skills                                                                                              |
| Any other MCP client        | Add the remote server `https://app.peal.social/api/mcp` ([Connect an MCP client](https://docs.peal.social/peal-api/mcp))                                                                |

Peal's site also serves the skill for discovery, at
`https://peal.social/.well-known/agent-skills/index.json`, alongside the
[AI Agents guide](https://peal.social/agents/), [MCP overview](https://peal.social/mcp/),
[2026 Platform Specs](https://peal.social/platform-specs/), and
[`llms.txt`](https://peal.social/llms.txt).

## What each client reads

| Files                                     | Format                                           | Read by                                                                                                  |
| ----------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `plugin.json`, `mcp.json`                 | [Agent Plugins](https://agent-plugins.org) 1.0.0 | ChatGPT and Codex (`extensions.com.openai`), Hermes Agent (`extensions.com.nousresearch.hermes`), Cursor |
| `.claude-plugin/plugin.json`, `.mcp.json` | Claude's plugins                                 | Claude Code, claude.ai, Claude's desktop app and Cowork; OpenClaw takes it as a bundle                   |
| `.codex-plugin/plugin.json`, `.mcp.json`  | Codex plugins                                    | OpenAI Codex (`openai/plugins` layout)                                                                   |
| `.cursor-plugin/plugin.json`, `.mcp.json` | Cursor's plugins                                 | Cursor                                                                                                   |
| `server.json`                             | Official MCP Registry (`2025-12-11`)             | Official MCP Registry (`io.github.peal-social/peal`), VS Code, GitHub Copilot, downstream catalogs       |
| `skills/`                                 | Agent Skills                                     | every client above, ClawHub (OpenClaw & Hermes), and the `skills` command line                           |
| `assets/logo.svg`, `assets/icon.png`      |                                                  | vector logo/composer icon and 512×512 PNG listing icon                                                   |

The repository's root holds the marketplaces that point at this folder:
`.claude-plugin/marketplace.json` for Claude Code,
`.cursor-plugin/marketplace.json` for Cursor, and
`.agents/plugins/marketplace.json` for OpenAI Codex.

## Per-provider MCP visibility

Peal's MCP server adapts its exposed tool list per client platform so every
directory's policies and tool limits are satisfied automatically:

- **Claude, ChatGPT, Codex, Cursor, and default:** curated core catalog
  (35 tools, under Cursor's 40-tool ceiling) covering workspace lookup,
  social accounts, publishing, media alt text, comments, analytics, and
  short links — with zero AI media generation, ad spend, billing, or webhook
  tools.
- **Hermes, OpenClaw, and explicit `?provider=full`:** full safe catalog
  (129 tools, still excluding AI media generation, permanent comment
  deletion, person-only review replies, and ad-spend/webhook automation
  creation). Pass `?provider=hermes`, `?provider=openclaw`, or `?provider=full`
  when connecting through generic MCP proxies or SDKs whose `clientInfo.name`
  is `"mcp"`. Note that provider visibility is catalog curation (not access
  control): workspace roles and OAuth scopes are enforced on every call.

## Privacy

The plugin connects to Peal Cloud, whose
[privacy policy](https://peal.social/privacy) and
[terms](https://peal.social/terms) apply. It acts in the one workspace you
pick when you sign in, with what you allow on Peal's consent page.

## Licence

The plugin and the skills in this repository are under the Apache License 2.0,
unlike the server and the apps, which are under the GNU AGPL v3: each skill
has its own `LICENSE`, so anyone may install, change and share them. The copy published to ClawHub is
distributed under `MIT-0` per ClawHub's registry license terms (with its
bundled frontmatter adjusted to `license: MIT-0` and without the Apache-2.0
`LICENSE` file). The plugin published to ClawHub keeps the Apache-2.0
licence and ships the host manifests, the MCP configs and `skills/`, without
build files or tests.

ClawHub audits every release (ClawScan, SkillSpector). Its audit flags a
capability the skill's `description` leaves out, an environment variable the
frontmatter's `metadata.openclaw` does not declare, and a `curl -d` body. So
the description names every action, `metadata.openclaw.envVars` lists what
the examples use, and the curl examples send JSON with `--json`;
`test/skill.test.ts` keeps it that way.

## Keeping them true

`bun nx run peal-skills:test` ([`test/skill.test.ts`](test/skill.test.ts))
checks every `peal` command and flag, every curl call, every error code
and every MCP tool a skill names against the command line's help
(`peal-cli/out/help.txt`), the API's document
(`peal-contract/out/openapi.json`) and the server's tools
(`peal-mcp/out/tools.json`), and validates all four plugin manifests,
marketplace manifests, and `agents/openai.yaml`. Change a skill with the
command, the endpoint or the tool it names.
