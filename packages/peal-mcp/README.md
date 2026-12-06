# peal-mcp

[Peal's](https://peal.social) Model Context Protocol (MCP) server exposing 112 scoped tools for drafting, scheduling, publishing, reading analytics, uploading media, and replying to inbox threads across social platforms.

- **Hosted remote MCP endpoint:** `https://app.peal.social/api/mcp` (OAuth 2.1 with per-workspace consent)
- **Self-hosted endpoint:** served by `peal-server` at `/mcp` (or `/api/mcp`) on any Apache-2.0 Peal deployment
- **Tool manifest:** [`out/tools.json`](out/tools.json)

## Quick Connect

| Client | Setup |
| --- | --- |
| Claude Code | `/plugin install peal --marketplace peal-social/peal` |
| Cursor | Install from the Peal marketplace or add remote server `https://app.peal.social/api/mcp` |
| Hermes Agent | `hermes mcp add peal --url https://app.peal.social/api/mcp --auth oauth` |
| Any MCP client | Connect via streamable HTTP to `https://app.peal.social/api/mcp` |

```json
{
  "mcpServers": {
    "peal": {
      "url": "https://app.peal.social/api/mcp"
    }
  }
}
```

## Safety Guardrails & Scopes

- **Draft-only mode:** Grant `workspace:write` without `workspace:publish` so agents draft posts while humans review and publish.
- **Scoped access:** `workspace:read`, `workspace:write`, `workspace:publish`, and `workspace:ads`.
- **Human-only boundaries:** Deleting resources, confirming unconfirmed posts, changing billing/spend caps, disconnecting accounts, and rotating webhook secrets remain strictly human-only.
- **Idempotency & duplicate protection:** Every mutation supports `Idempotency-Key` and a 23-hour same-account duplicate guard.

## Resources

- [Peal MCP overview](https://peal.social/mcp/) · [AI Agents guide](https://peal.social/agents/)
- [MCP documentation](https://docs.peal.social/developers/mcp) · [Agent Skills & plugins](../peal-skills/README.md)
- [2026 Platform Specs & API Limits](https://peal.social/platform-specs/) · [Pricing](https://peal.social/pricing/) (first 2 connected accounts free, no credit card)
- [Machine-readable site index (`llms.txt`)](https://peal.social/llms.txt) · [API Catalog (`/.well-known/api-catalog`)](https://peal.social/.well-known/api-catalog)
