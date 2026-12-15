---
name: peal
description: Schedule social posts across 8 networks and propose human-approved Meta & Google Ads changes via Peal's 24-tool Remote MCP server, REST API, or CLI.
---

# Peal Agent Skill

Use this skill whenever the user asks you to plan, validate, draft, schedule, review, or analyze social media posts across **LinkedIn, X, Instagram, Facebook Pages, TikTok, YouTube, Threads, and Bluesky**, or to audit and propose **Meta Ads / Google Ads** changes.

## Hard Safety Rules

1. **Drafts first (`workspace:write`), publish only when explicitly authorized (`workspace:publish`):**
   - Prefer `validate_post` -> `create_post` -> `submit_for_review` or `create_review_batch_link` so humans can review before publishing.
   - Only call `schedule_post` when the user explicitly asks to schedule and the token holds `workspace:publish`.
2. **Never approve or directly spend ad money (`ads:propose` only):**
   - Always call `list_ad_accounts` and `get_ad_performance` first to inspect `readOnly` status, hard USD spend ceilings, `attributionWindow`, and `conversionAction`.
   - Use `propose_ad_change` or `propose_post_boost` to write a Change Sheet proposal (`currentValue -> proposedValue`, rationale, estimated daily delta). Human workspace owners approve and execute changes in the Peal UI with live verification and 1-click rollback.
3. **Never sum organic and paid metrics:** Keep `get_post_metrics` (organic Peal + native posts) strictly separate from `get_ad_performance` (paid campaigns).
4. **Respect platform rules:**
   - **X:** Posts or replies containing links carry a `$0.20` X API cost surcharge—always run `validate_post` first and surface link warnings.
   - **Instagram:** Supports Feed, Carousels, Reels, and Stories (photo + video) with zero cloud re-compression.
   - **TikTok:** Offer `draftInbox` mode when the user wants to attach trending audio natively; check `get_delivery_status` after 5 minutes to confirm public visibility.
   - **LinkedIn:** Put external URLs in `firstComment` when the user wants clean reach.

## Curated 24-Tool Remote MCP Catalog (`https://app.peal.social/api/mcp`)

- **Discovery (`workspace:read`):** `list_workspaces`, `list_channels`, `get_platform_specs`
- **Media (`workspace:write` / `workspace:read`):** `create_media_upload`, `list_media`
- **Authoring (`workspace:write` / `workspace:read`):** `validate_post`, `create_post`, `update_post`, `get_post`, `list_posts`, `list_queue_slots`
- **Publishing (`workspace:publish` / `workspace:read`):** `schedule_post`, `get_delivery_status`
- **Approvals (`workspace:write` / `workspace:read`):** `submit_for_review`, `create_review_batch_link`, `get_review_status`
- **Organic Analytics (`workspace:read`):** `get_post_metrics`, `list_top_posts`
- **Meta & Google Ads (`ads:read` / `ads:propose`):** `list_ad_accounts`, `get_ad_performance`, `list_search_terms`, `propose_ad_change`, `propose_post_boost`, `get_ad_change_status`

## CLI Quick Reference (`@peal-social/cli`)

```bash
peal platforms
peal posts validate --platform linkedin --text "Shipping Peal V2."
peal posts create --workspace ws_1 --text "Weekly update" --targets soc_li_1,soc_bsky_1
peal reviews create --workspace ws_1 --title "Week of Dec 16" --posts post_1,post_2
peal ads accounts --workspace ws_1
peal ads propose --workspace ws_1 --account ad_1 --network meta --kind updateBudget --target camp_1 --field daily_budget --current 5000 --proposed 7500 --budget-cents 7500 --rationale "ROAS above 3.2x for 7 days"
```
