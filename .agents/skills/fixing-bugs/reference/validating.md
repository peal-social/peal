# Validating a Bug Report

Confirm that the reported bug exists on the current branch before writing any test or touching source code.

## Steps

1. **Check Trail learnings first.** Before grepping or reading source files, query `.trail/learnings/` for past decisions, platform quirks, and ruled-out fixes:

   ```sh
   trail ask "<symptom, error tag, or area>" --source
   ```

   If a learning explains that the behavior is intentional or documents a known constraint, verify against the cited code before proceeding.

2. **Check open PRs.** Search open pull requests on `peal-social/peal` for the issue number or root-cause symbols:

   ```sh
   gh pr list --repo peal-social/peal --state open --search "<issue number or keywords>" --json number,title,url,headRefName
   ```

   If an open PR already fixes the same root cause, inspect its diff (`gh pr diff <PR> --repo peal-social/peal`) only as far as needed to confirm, then stop with `already-fixed`.

3. **Check the version or commit gap.** Compare the reported commit SHA, Docker image tag, `@peal-social/cli` / SDK version, or date on `peal.social` against the current branch:

   ```sh
   git log --oneline -n 20 -- <suspected-path>
   ```

   If a commit on the current branch already fixed the root cause, stop with `already-fixed` and cite the fixing commit.

4. **Locate the code path.** Map the symptom to Peal's 14-package Bun workspace:
   - `packages/shared` — shared schemas, plan limits, platform limits, pricing, webhook/event shapes (`Apache-2.0`)
   - `packages/domain` — `@alchemy.run/domain` aggregates, commands, events, rejections, policies, views, APIs (`Apis.api.ts`, `PublicRest.api.ts`), Z3 proofs (`prove/`)
   - `packages/server` — HTTP/OAuth/MCP server, social & ads adapters (`src/adapters/{social,ads}`), workers, Drizzle/Postgres & memory stores (`src/db/`), billing, mail, config (`src/config/ServerConfig.ts`), TLA+ specs (`tla/`)
   - `packages/ui` — Effect UI design tokens and primitives
   - `packages/app` — Effect UI web application (`app.peal.social`)
   - `packages/cli` — `@peal-social/cli` command-line client
   - `packages/emails` — transactional email templates
   - `packages/site` — Astro 7 marketing site and documentation (`src/content/docs/`, `src/lib/docs-nav.ts`)
   - `packages/sdk` — OpenAPI 3.1.0 export (`src/export-openapi.ts`) and Fern config (`fern/openapi/openapi.json`)
   - `packages/skills` — generated user-facing agent skill (`skills/peal/SKILL.md`, `Apache-2.0`)
   - `packages/e2e` — cross-layer integration and browser suites
   - `packages/stacks`, `packages/oxlint`, `packages/utils` — infrastructure stacks, custom lint rules, workspace scripts/invariants

5. **Trace the claim in source.** Follow the data from entry point (UI/CLI/REST/MCP/worker) through domain handlers, policies, adapters, and store queries to the symptom. Never trust reporter claims about internal behavior without verifying the exact lines in code.

6. **Check intended behavior and Cloud vs Self-Hosted rules.** Read the relevant page under `packages/site/src/content/docs/` (and `SELF_HOST.md` for self-hosting). Explicitly check intentional product and environment differences:
   - **X links on Peal Cloud:** X posts, threads, and replies on Peal Cloud cannot include links ($0.20 X API fee) unless using a BYO X app or self-hosting (`packages/site/src/content/docs/guides/x-links-and-costs.mdx`, `platforms/x.mdx`).
   - **YouTube and TikTok Direct Post approval:** An API, MCP, or agent request to schedule or publish a YouTube post or TikTok Direct Post (`deliveryMode !== "draftInbox"`) without prior human approval in Peal returns `HumanSessionRequired` (`packages/domain/src/publishing/Post.aggregate.ts`, `requiresHumanApprovalForTargets`). Once a signed-in person (owner or approver) approves the post, the agent can schedule it; editing after approval requires approval again (`packages/site/src/content/docs/platforms/youtube.mdx`, `platforms/tiktok.mdx`, `agents/permissions.mdx`).
   - **Agent hard boundaries:** Agents can never approve, reject, or rollback ad changes, raise spend caps, cancel subscriptions, remove payment methods, or erase workspaces (`packages/site/src/content/docs/agents/permissions.mdx`).
   - **Billing & currencies:** Peal SaaS plans are priced in USD only (Stripe Managed Payments handles tax/buyer currency), while connected external Ad Accounts operate in their native ISO-4217 currency.
   - **Accessibility barriers:** Treated as real bugs, never dismissed as enhancements.

   Documented intentional behavior is `not-a-bug`. If the code is right but the docs are wrong or misleading, stop with `not-a-bug`, name the docs page and the wrong claim in `summary`, and hand the change to `.agents/skills/writing-docs/SKILL.md` (`fix_route: "docs"` in `triaging-issues`).

7. **Run a cheap throwaway repro when reading leaves doubt.** If code inspection alone is inconclusive, run a targeted test or throwaway repro script (see [writing-tests.md](writing-tests.md)), then delete any throwaway file before writing the permanent regression test in Step 3.

8. **Widen the blast radius.** Check what else the same root cause affects:
   - Sibling social or ad platforms sharing the same adapter/helper
   - Peal Cloud vs self-hosted execution paths, or memory vs Postgres store implementations
   - Silent data corruption or wrong state transitions vs an immediate error
   - Authorization, privacy, money/spend ceilings, or concurrent worker races

   Note these findings so the regression test covers the highest-risk sibling case.

## Outcomes

| Outcome            | When                                                                                                                                                                                                                                                                                             | Next                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirmed`        | Root cause located on current branch and fits fix limits                                                                                                                                                                                                                                         | Step 3 ([writing-tests.md](writing-tests.md))                                                                                                                                                                                          |
| `already-fixed`    | Fixed on current branch since reported version, or an open PR already fixes the same root cause                                                                                                                                                                                                  | Step 7; cite fixing commit or PR                                                                                                                                                                                                       |
| `not-a-bug`        | Behavior is intentional/documented (including Cloud vs self-hosted policy), caused by user misconfiguration, or the code is correct and only the docs are wrong                                                                                                                                  | Step 7; explain why and link docs                                                                                                                                                                                                      |
| `not-reproducible` | Code path contradicts the report and repro passes                                                                                                                                                                                                                                                | Step 7; describe what was checked                                                                                                                                                                                                      |
| `needs-info`       | Report lacks details required to locate or reproduce (environment, version, steps, error/`requestId`, platform shape)                                                                                                                                                                            | Step 7; list exact missing details                                                                                                                                                                                                     |
| `needs-team`       | Bug is real, but fix exceeds size/path limits, requires Drizzle/DDL migration, breaks persisted aggregate state or public API/events, or involves money/architectural design — **or** the report describes an unreported security vulnerability, credential leak, or cross-workspace data access | Step 7; summarize what the fix needs (for security: set `escalation.reason: "security"`, put NO root cause, file path, reproduction, or exploit details in `fix-result.json`, and point only to the private channels in `SECURITY.md`) |

> Only `confirmed` proceeds to source changes. When unsure between `confirmed` and `needs-info`, choose `needs-info`. When unsure between `confirmed` and `needs-team`, choose `needs-team`.

## Common Mistakes

- Skipping `trail ask` and repeating a ruled-out diagnosis
- Re-fixing a bug already addressed by an open PR or recent commit on `main`
- Trusting the reporter's internal diagnosis without reading the code
- Treating documented Peal Cloud, YouTube/TikTok Direct Post `HumanSessionRequired`, or agent-permission rules as bugs
- Leaving throwaway reproduction files in the working tree
