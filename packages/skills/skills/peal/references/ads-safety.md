# Paid Ads Safety Containment & Change Sheets

Peal supports 4 paid ad networks: **Meta Ads** (Graph API v27), **Google Ads** (v26+), **TikTok Ads** (Marketing API v1.3), and **X Ads** (v12, enabled by default when `X_ADS_CONSUMER_KEY` / `X_ADS_CONSUMER_SECRET` are configured; set `X_ADS_ENABLED=false` to disable).

## Core Safety Invariants

1. **Read-only by default**: newly connected ad accounts start in `connectedReadOnly` with `0` spend caps.
2. **Propose-only for AI agents**: API keys and MCP tokens with `ads:propose` can create Change Sheets (`POST /v1/ads/change-sheets`), always entering `pendingApproval`.
3. **Human-only approvals, caps, and rollbacks**: `PATCH /v1/ads/accounts/{adAccountId}`, `POST /v1/ads/change-sheets/{changeSheetId}/approve`, `reject`, `rollback`, and ad account connect/disconnect routes require an interactive human browser session (`403 HUMAN_SESSION_REQUIRED` for API/MCP callers).
4. **Paused-by-default creation**: newly created campaigns start `PAUSED` (Meta/Google/X) or `DISABLE` (TikTok).
5. **Split budget delta guardrails**: default `20%` learning-phase warning threshold (`learningPhaseWarning: true`) vs `50%` hard 24-hour block (`400 SPEND_CEILING_EXCEEDED`).
6. **Native ISO-4217 currencies**: connected ad accounts operate in their native ISO-4217 currency (`0`, `2`, or `3` minor-unit decimals), while Peal SaaS billing stays USD-only.
