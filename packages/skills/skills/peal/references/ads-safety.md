# Paid Ads Safety Containment & Change Sheets

Peal supports 4 paid ad networks: **Meta Ads** (Graph API v27), **Google Ads** (v26+), **TikTok Ads** (Marketing API v1.3), and **X Ads** (v12, off by default; turn it on with `X_ADS_ENABLED=true` plus `X_ADS_CONSUMER_KEY` / `X_ADS_CONSUMER_SECRET`).

## Core Safety Invariants

1. **Read-only by default**: newly connected ad accounts start in `connectedReadOnly` with `0` spend caps.
2. **Propose-only for AI agents**: API keys and MCP tokens with `ads:propose` can create Change Sheets (`POST /v1/ads/change-sheets`), always entering `pendingApproval`.
3. **Human-only approvals, caps, and rollbacks**: `PATCH /v1/ads/accounts/{adAccountId}`, `POST /v1/ads/change-sheets/{changeSheetId}/approve`, `reject`, `rollback`, and ad account connect/disconnect routes require an interactive human browser session (`403 HUMAN_SESSION_REQUIRED` for API/MCP callers).
4. **Paused-by-default creation**: newly created campaigns start `PAUSED` (Meta/Google/X) or `DISABLE` (TikTok).
5. **24-hour change limits**: a daily budget moves by at most `50%` in 24 hours, earlier changes included, measured from the budget Peal reads from the ad network. At most `10` campaigns are created per ad account in 24 hours. Both hold on every route, on approval. `learningPhaseWarning: true` marks a change above `20%`.
6. **Owners see what runs**: the Change Sheet and the approval email show the numeric daily budget, the live current one, the target, and which API key or app proposed it. Text in `currentValue` and `proposedValue` is replaced for budget changes, so always set the numeric budget.
7. **Native ISO-4217 currencies**: connected ad accounts operate in their native ISO-4217 currency (`0`, `2`, or `3` minor-unit decimals), while Peal SaaS billing stays USD-only.
8. **Spend deltas are computed by Peal**: `estimatedDailySpendDeltaCents` on a proposal is ignored on the Change Sheet. Peal works it out from the live budget it reads.
9. **Unknown outcomes stay unknown**: when the ad network gives no clear answer, the Change Sheet is `outcomeUnknown`, not `failed`. Don't propose the change again: an owner checks the ad network and settles it with `ResolveAdChangeOutcome` (human session only).
10. **Boosts name a published post**: `targetRef` is `<page id>_<post id>` on Facebook or `ig:<account id>:<media id>` on Instagram. Send the audience, the schedule and, for EU and EEA countries, `dsaBeneficiary` and `dsaPayor` in `boostSpec` (REST) or as JSON in `specJson` (MCP). The campaign is created paused.
