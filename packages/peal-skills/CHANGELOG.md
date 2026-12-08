# peal-skills

What changed in each release of Peal's agent skill, plugin manifests, and MCP Registry listing.

## 0.2.3

- The guide's idempotency section says what the API now does with a repeated key: within 24 hours of a success, the same request gets its first answer back; after that, a post made or edited under the key still applies once within 30 days, and other changes may apply again. It also names `idempotency_key_in_use` (409), which asks to wait `Retry-After` and send again with the same key, and says a key reused with another request is refused for 30 days.
- The skill and the plugin manifests stay under Apache-2.0 while the rest of Peal moves to AGPL-3.0-only.

## 0.2.2

- The skill's description and the guide now also name hiding, unhiding and deleting comments (command line only), private replies, deleting and retrying posts, approving or rejecting a post a member asked for, importing media, revoking connect links, deleting queues, tags, signatures, social account sets and posting defaults, deleting webhook endpoints, and pausing a boost. ClawHub's audit of 0.2.1 flagged comment moderation as missing from the description.
- Codex's `agents/openai.yaml` says the skill is for a Peal workspace, used when the user asks for Peal, and its MCP server description lists what the server does.

## 0.2.1

- The skill's description and the guide now name everything it can do: managing social accounts and connect links, deleting media, direct messages, link settings, and paid boosts with their spend. Each of these runs only when the user asks.
- `SKILL.md` declares `PEAL_URL`, `PEAL_API_KEY` and `IDEMPOTENCY` for OpenClaw, all optional, since MCP signs in with OAuth.
- The curl examples send JSON bodies with `--json`, which needs curl 7.82 or later.
- ClawHub gets the plugin with each release, not just the skill.

## 0.2.0

- Harden remote MCP OAuth 2.1, per-provider tool curation, and plugin manifests (Agent Plugins, Claude, Cursor, Codex) for directory validation.
- Add `server.json` for automated Official MCP Registry publishing and ClawHub skill publishing.
