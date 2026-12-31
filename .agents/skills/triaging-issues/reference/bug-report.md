# Bug Report Triage

Covers all three Peal bug forms:

- **General bug** (`.github/ISSUE_TEMPLATE/bug.yml`, label `bug`)
- **Platform behaviour** (`.github/ISSUE_TEMPLATE/platform.yml`, label `bug`, title prefix `[Platform] `)
- **Accessibility barrier** (`.github/ISSUE_TEMPLATE/accessibility.yml`, label `accessibility` — barriers ARE bugs in Peal)

Follow every step in order.

## Step 1 — Check for Sufficient Details

Check for the minimum details needed to locate and reproduce:

- **General bug (`bug.yml`):**
  - Environment (`peal.social` Cloud, self-hosted instance, or running from source)
  - Affected component/package
  - Version (commit SHA, Docker image tag, SDK/CLI version, or date on `peal.social`)
  - Expected vs actual behavior + steps to reproduce (or error message / `requestId` / logs)
- **Platform behaviour (`platform.yml`):**
  - Platform (LinkedIn profile/page, X, Instagram, Facebook Pages, TikTok, YouTube, Threads, Bluesky, Meta Ads, or Google Ads) and area (connect, publish, media, threads, unconfirmed/double-post, analytics, Ads Change Sheets)
  - Environment (`peal.social`, self-hosted, or source)
  - Post shape (character length, links, mentions, parts, media type/size/duration/dimensions) and sanitized error / server log
- **Accessibility barrier (`accessibility.yml`):**
  - Page or feature (`app.peal.social` screen or `peal.social` page)
  - The barrier (what the user tried to do and what blocked them)
  - Assistive technology, browser, OS, zoom/contrast, or keyboard-only setup

If critical details are missing, pick `needs-info` with `labels_to_add: ["requires-more"]` and `comment_template: "needs-repro"` (missing reproduction) or `"needs-info"` (missing version/environment/logs/platform shape) and list the exact missing items in `summary`. **Stop.**

Reminder: if the reporter accidentally pasted secrets, tokens, cookies, `PEAL_ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`, or real customer content, immediately warn them to rotate the leaked credential and flag for a maintainer to redact the comment history (`escalate` if sensitive exposure).

## Step 2 — Check Trail Learnings and Docs for Intentional Behavior

Before treating anything as a bug, query `.trail/learnings/` and read the matching page in `packages/site/src/content/docs/`:

```sh
trail ask "<symptom, platform, or feature>" --source
```

Explicitly check Peal's documented intentional behaviors and Cloud vs Self-Hosted differences:

- **X links on Peal Cloud:** X posts, threads, and replies on Peal Cloud cannot include links ($0.20 X fee) unless using a BYO X app or self-hosting (`packages/site/src/content/docs/guides/x-links-and-costs.mdx`, `platforms/x.mdx`).
- **YouTube and TikTok Direct Post approval:** Scheduling or publishing a YouTube post or TikTok Direct Post (`deliveryMode !== "draftInbox"`) via API key, MCP, or agent without prior human approval in Peal returns `HumanSessionRequired` (`packages/domain/src/publishing/Post.aggregate.ts`, `requiresHumanApprovalForTargets`). Once a signed-in person (owner or approver) approves the post, the agent can schedule it; editing after approval requires approval again (`packages/site/src/content/docs/platforms/youtube.mdx`, `platforms/tiktok.mdx`, `agents/permissions.mdx`).
- **Agent permission boundaries:** Agents can never approve, reject, or rollback ad changes, raise spend caps, cancel subscriptions, remove payment methods, or erase workspaces (`packages/site/src/content/docs/agents/permissions.mdx`).
- **Platform native limits:** Character counts, aspect ratios, video durations, file sizes, or API restrictions documented under `packages/site/src/content/docs/platforms/` and `packages/site/src/content/docs/platforms.mdx`.
- **SaaS pricing vs Ad Account currency:** Peal SaaS plans are set in USD only (Stripe Managed Payments handles tax/buyer currency), while connected external Ad Accounts (Meta, Google, TikTok, and gated X Ads) operate in their native ISO-4217 currency (`packages/site/src/content/docs/guides/billing.mdx`, `guides/ads.mdx`).

**If explicitly documented as intentional:** pick `outcome: "close"`, `comment_template: "close-invalid"`. Explain why it works this way and link the exact docs page (see [doc-links.md](doc-links.md)). **Stop.**

**If intentional in code but undocumented or misleading in docs:** route to [docs.md](docs.md) (`fix` with `fix_route: "docs"`, or `escalate`).

**Otherwise:** continue to Step 2.5.

## Step 2.5 — Check for User or Configuration Error

Check whether the symptom stems from:

- Misconfigured self-hosting environment variables (`packages/site/src/content/docs/environment-variables.mdx`, `SELF_HOST.md`) or OAuth redirect URIs (`self-hosting/platform-apps.mdx`)
- Missing API key scopes (`workspace:read`, `workspace:write`, `workspace:publish`, `ads:read`, `ads:propose`) or session-only endpoint called with an API key (`developers/authentication.mdx`)
- Calling an endpoint or payload format that diverges from `packages/sdk/fern/openapi/openapi.json`

Even if user error looks likely, still inspect the code in Step 3 to confirm no real bug or misleading error message exists. If no bug is found, pick `needs-info` (`labels_to_add: ["requires-more"]`, `comment_template: "needs-info"`), explain the documented setup/usage with a docs link, and ask the author to confirm whether that resolves it. Do not close prematurely.

## Step 3 — Validate the Bug in the Codebase

Trace the path on the current branch across Peal's packages:

- Domain rules & rejections: `packages/domain/src/{access,accounts,ads,analytics,billing,publishing,reviews,shared}/` and `Apis.api.ts` / `PublicRest.api.ts`
- Platform adapters & workers: `packages/server/src/adapters/{social,ads}/`, `packages/server/src/workers/`, `packages/server/src/http/`, `packages/server/src/mcp/`
- Persistence & config: `packages/server/src/db/`, `packages/server/src/config/ServerConfig.ts`
- Shared schemas & limits: `packages/shared/src/`
- UI & web app: `packages/ui/src/`, `packages/app/src/`
- CLI / emails / site / SDK: `packages/{cli,emails,site,sdk}/src/`

Check `git log --oneline -n 15 -- <file>` to verify it wasn't already fixed since the reporter's commit/date.

**Outcomes from code inspection:**

- **Already fixed on `main`:** `outcome: "close"`, `comment_template: "close-invalid"`, citing the fixing commit/PR and advising to upgrade/retest.
- **Code is correct, docs are unclear/wrong:** load [docs.md](docs.md) and pick `fix` (`fix_route: "docs"`) or `escalate`.
- **Expected behavior verified in code:** `outcome: "close"`, `comment_template: "close-invalid"`, explaining the behavior with code/docs reference.
- **Details are present, cannot confirm or rule out (e.g. live platform API change or hosted-only state):** `outcome: "escalate"` with `escalation.root_cause` stating what remains unverified.
- **Bug confirmed on current branch:** continue to Step 4.

## Step 4 — Assess Priority

| Priority   | Criteria                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `critical` | Security vulnerability, personal data exposure, data loss, unintended ad spend / billing charge, complete outage, or duplicate-publish loop |
| `high`     | Major publishing, connection, approval, ads, billing, self-hosting, or accessibility blocker with no workaround                             |
| `medium`   | Partially broken feature, platform edge case, or workaround exists                                                                          |
| `low`      | Minor cosmetic/UI glitch, low-impact edge case, or small UX papercut                                                                        |

## Step 5 — Choose Outcome (`fix` vs `escalate`)

Load [outcomes.md](outcomes.md) and apply the fix limits:

| Condition                                                                                         | Outcome                          | Labels                                       |
| ------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------- |
| `critical` priority, security, privacy, data loss, or money/ad-spend design                       | `escalate`                       | `needs-owner` (+ `bug` or `accessibility`)   |
| Confirmed root cause, fits every fix limit, unambiguous fix                                       | `fix` (`fix_route: "bug"`)       | `bug` (or `accessibility` for a11y barriers) |
| Architectural, cross-package, Drizzle/DDL migration, breaking persisted state/API, or over limits | `escalate` (`escalation` object) | `needs-owner` (+ `bug` or `accessibility`)   |

- **`fix` summary:** 1–2 crisp sentences naming what breaks and the exact file/function confirmed.
- **`escalate` summary:** neutral reporter-facing explanation of what is confirmed and why maintainers need to handle it (put internal technical details in `escalation`, never public secrets).
