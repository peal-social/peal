# peal-mcp

[Peal's](https://peal.social) Model Context Protocol (MCP) server exposing a curated, per-provider scoped catalog of tools (35 core tools for Claude, ChatGPT, Codex, and Cursor; 129 safe tools on the `full` / Hermes / OpenClaw profile) for drafting, validating, scheduling, publishing, reading analytics, describing media, and replying to inbox comments across social platforms.

- **Hosted remote MCP endpoint:** `https://app.peal.social/api/mcp` (Streamable HTTP, MCP revisions `2025-11-25`, `2025-06-18`, and `2025-03-26`, OAuth 2.1 with RFC 9728 401 discovery and per-workspace consent)
- **Self-hosted endpoint:** served by `peal-server` at `/mcp` (or `/api/mcp`) on any Apache-2.0 Peal deployment
- **Tool manifest:** [`out/tools.json`](out/tools.json)

## Quick Connect

| Client | Setup |
| --- | --- |
| Claude Code | `/plugin install peal --marketplace peal-social/peal` |
| Claude / ChatGPT / Codex | Connect remote MCP server `https://app.peal.social/api/mcp` or install the plugin |
| Cursor | Install from the Peal marketplace or add remote server `https://app.peal.social/api/mcp` |
| Hermes Agent | `hermes mcp add peal --url https://app.peal.social/api/mcp --auth oauth` |
| Any MCP client | Connect via Streamable HTTP to `https://app.peal.social/api/mcp` (add `?provider=full` for extended tools) |

```json
{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://app.peal.social/api/mcp"
    }
  }
}
```

## Safety Guardrails & Per-Provider Visibility

- **Per-provider visibility (`McpServer.visibility`):** Directory clients (`claude`, `openai`, `cursor`, and `default`) receive a curated 35-tool core catalog (`<= 40` tools, compact JSON Schemas, human-readable `title`, and accurate `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint` annotations) with ad, billing, automation, and webhook tools hidden.
- **Draft-only mode:** Grant `workspace:write` without `workspace:publish` so agents draft posts while humans review and publish (`automations:manage` and `webhooks:manage` require `workspace:publish`).
- **Scoped access:** `workspace:read`, `workspace:write`, `workspace:publish`, and `workspace:ads` (plus `offline_access` for refresh tokens).
- **Human-only boundaries:** AI media generation (`assistant`), binary media uploads, deleting resources or comments, replying to reviews, confirming unconfirmed posts, starting or increasing ad spend, creating or activating automations, changing billing/spend caps, disconnecting accounts, and rotating webhook secrets remain strictly outside MCP.
- **Auto-bound workspace:** `workspace_Current_get` reports the signed-in workspace, and workspace-scoped tools automatically default `workspaceId` / `key` to the authenticated workspace when omitted.
- **Idempotency & duplicate protection:** Every mutation supports `Idempotency-Key` / `commandId` and a 23-hour same-account duplicate guard.

## Resources

- [Peal MCP overview](https://peal.social/mcp/) · [AI Agents guide](https://peal.social/agents/)
- [MCP documentation](https://docs.peal.social/developers/mcp) · [Agent Skills & plugins](../peal-skills/README.md)
- [2026 Platform Specs & API Limits](https://peal.social/platform-specs/) · [Pricing](https://peal.social/pricing/) (first 2 connected accounts free, no credit card)
- [Machine-readable site index (`llms.txt`)](https://peal.social/llms.txt) · [API Catalog (`/.well-known/api-catalog`)](https://peal.social/.well-known/api-catalog)
