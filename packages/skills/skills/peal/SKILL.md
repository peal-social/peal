---
name: peal
description: Schedule social posts across 8 networks, manage client review batches, and inspect or propose Meta & Google Ads Change Sheets via Peal's Domain-derived Remote MCP server and CLI.
---

# Peal Agent Skill

Peal is an open-source social media scheduling (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and Meta/Google Ads control plane. Its HTTP API, CLI, and Remote MCP server are all derived directly from `@peal/domain` via `@alchemy.run/domain/{Http,Cli,Ai}`.

## Remote MCP Endpoint (Streamable HTTP)

Connect your MCP client (Claude Desktop, Cursor, or custom agent) to:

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

OAuth 2.1 Protected Resource Metadata is published at `/.well-known/oauth-protected-resource`. All 20 curated MCP tools are included on every plan (including Free `$0/mo` and AGPL self-hosted `$0`).

### Exposed MCP Tools (`Peal_<Call>_<op>`)

- **Workspace & Reads:** `Peal_WorkspaceMembers_get`, `Peal_WorkspaceConnections_get`, `Peal_WorkspaceEntitlements_get`, `Peal_WorkspacePosts_get`, `Peal_WorkspaceReviews_get`, `Peal_WorkspaceAnalytics_get`, `Peal_WorkspaceAds_get`
- **Social Publishing & Media:** `Peal_ReserveMediaUpload_send`, `Peal_MarkMediaReady_send`, `Peal_CreatePost_send`, `Peal_UpdatePost_send`, `Peal_SubmitPostForReview_send`, `Peal_SchedulePost_send`, `Peal_CancelPost_send`, `Peal_ConfigureQueueSlots_send`, `Peal_CreateReviewBatch_send`, `Peal_CreateConnectLink_send`
- **Paid Ads (Read + Propose ONLY):** `Peal_ProposeAdChange_send`, `Peal_RecordOrganicPostMetrics_send`, `Peal_RecordPaidCampaignSnapshot_send`

## Hard Safety Rules for AI Agents

1. **Ads are read-only + Change Sheet proposals only:** `Peal_ApproveAdChange_send`, `Peal_RejectAdChange_send`, `Peal_RollbackAdChange_send`, `Peal_ConfigureAdAccountWrites_send`, `Peal_EraseWorkspace_send`, and `Peal_CancelSubscription_send` are structurally omitted from the MCP server. Always propose ad mutations with a clear `rationale`, `currentValue`, `proposedValue`, and spend delta for a human owner to approve in the Peal UI.
2. **Never blend organic and paid metrics:** Organic metrics (`Peal` / `Native`) and paid campaign rows (`attributionWindow`, `conversionAction`) are kept strictly separate.
3. **X API `$0.20` link guardrail:** Before putting an outbound URL in an X post body, warn the user about the `$0.20` X API link surcharge or place the link in a thread self-reply.
4. **TikTok delivery:** Prefer Draft / Inbox mode when human sound/caption polish is desired; Direct Posts are verified publicly live 5 minutes after publishing.

## CLI (`@peal-social/cli`)

Every command and read view is generated directly from `PealApi` via `@alchemy.run/domain/Cli`:

```sh
export PEAL_API_URL="https://app.peal.social"
export PEAL_API_KEY="peal_live_..."

peal workspace-connections get --key ws_123
peal create-post --json '{"workspaceId":"ws_123","postId":"post_1","idempotencyKey":"k1","parts":[{"text":"Hello","mediaIds":[]}],"targets":[{"targetId":"t1","socialAccountId":"soc_1","platform":"linkedin"}]}'
peal workspace-posts get --key ws_123
peal workspace-ads get --key ws_123
```
