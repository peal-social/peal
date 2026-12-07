# Page Shapes & Word-Count Budgets

Every page in `packages/peal-docs/docs/` follows one of six fixed shapes. Fixed
shapes let returning readers scan any section immediately and keep prose from
drifting into sprawling essays.

| Page archetype                                                                       | Target EN word budget                  | Diagram                            |
| ------------------------------------------------------------------------------------ | -------------------------------------- | ---------------------------------- |
| [Section hub](#section-hubs)                                                         | 120–250 words                          | Optional (Overview only)           |
| [Mental-model / concept page](#mental-model--concept-pages)                          | 400–850 words                          | 1 purposeful diagram               |
| [PealCreative workflow page](#peal-creative-workflow-pages)                          | 350–700 words                          | Only if multi-state or lifecycle   |
| [PealAPI quickstart / cookbook](#peal-api-quickstarts--cookbooks)                    | 450–900 words                          | Optional (for multi-step flows)    |
| [API Reference overview / contract guide](#api-reference-overviews--contract-guides) | 400–800 words (excl. generated tables) | 1 diagram for protocols/lifecycles |
| [Changelog entry](#changelog-entries)                                                | 40–150 words per item                  | None                               |

Word budgets exclude fenced code blocks and auto-generated tables. If a draft
runs over budget, cut filler, split unrelated tasks, or move reference minutiae
into OpenAPI schemas.

---

## Section hubs

Used for `docs/index.mdx`, `docs/peal-creative/index.mdx`, and
`docs/peal-api/index.mdx` (plus French mirrors under `docs/fr/`).

A hub answers two questions: **what this area covers** and **where to go next**.
It never repeats conceptual chapters and never narrates its own outline ("This
page introduces…").

### Structure (4 parts in order)

1. **Frontmatter** (`title`, 1-sentence `description`, `sidebar.icon`).
2. **One short technical paragraph** (2–4 sentences) stating plainly what this
   surface does.
3. **Optional coding-agent `<Prompt actions={["copy"]}>`** (on Overview and
   PealAPI hubs only).
4. **Path-chooser `<CardGroup cols={2}>`** linking to the highest-leverage
   starting pages (4–6 cards max).

### Template

```mdx
---
title: PealAPI
description: Build integrations with Peal's HTTP API, TypeScript SDK, CLI, MCP server, and webhooks.
sidebar:
  icon: code-xml
  order: 1
---

PealAPI exposes workspaces, social accounts, media uploads, post scheduling,
inbox messaging, analytics, ads, automations, and webhooks under `/api/v1`,
backed by an OpenAPI 3.1 contract and a zero-dependency TypeScript SDK.

<Prompt description="Using a coding agent? Start here." actions={["copy"]}>
  Read https://docs.peal.social/peal-api/llms.txt and follow the PealAPI
  quickstart. Use PEAL_API_KEY from the environment and confirm before
  scheduling any public post.
</Prompt>

## Start here [#start-here]

<CardGroup cols={2}>
  <Card title="API quickstart" href="/peal-api/quickstart" icon="terminal">
    Authenticate, upload media, and schedule your first post in five minutes.
  </Card>
  <Card
    title="Authentication & OAuth"
    href="/peal-api/authentication"
    icon="key-round"
  >
    Workspace API keys, OAuth 2.1 with PKCE, and least-privilege permissions.
  </Card>
  <Card title="Webhooks" href="/peal-api/webhooks" icon="webhook">
    Verify HMAC-SHA256 signatures, handle retries, and subscribe to events.
  </Card>
  <Card title="API Reference" href="/reference" icon="braces">
    Every `/api/v1` endpoint, schema, and error envelope from OpenAPI 3.1.
  </Card>
</CardGroup>
```

Pair every hub folder with a clean `meta.$.ts` declaring explicit page order
and subgroup titles.

---

## Mental-model & concept pages

Used for Overview architecture/security/platform overview pages and PealAPI
concept chapters (for example, post lifecycle, multi-tenant partner model,
permission boundaries).

### Structure (5 parts in order)

1. **Opening paragraph**: Define the domain model directly in plain words. Bold
   each core noun the first time it appears.
2. **One purposeful diagram**: Show the boundaries, state transitions, or
   containment relationships a reader would otherwise get wrong.
3. **One `##` section per concept** in the order a newcomer meets them, each
   ending with a concrete rule or a minimal snippet.
4. **Limits & invariants**: Only real constraints verified in code (use
   `{{platform-*}}` / `{{retention-*}}` variables rather than hardcoded numbers).
5. **Next links**: 2–3 direct links to the task or reference page.

### Template

```mdx
---
title: Post lifecycle
description: How a post moves from draft to published, how per-target states resolve, and how to handle unconfirmed deliveries.
sidebar:
  icon: git-branch
---

A **post** holds content parts and one **target** per connected social account.
Each target publishes independently, so a post can succeed on one network while
failing or waiting for confirmation on another.

<Diagram
  variant="post-lifecycle"
  caption="Post and per-target states from draft to terminal outcome."
/>

## Drafts and validation [#drafts]

A post created without `schedule` stays in `draft`. Peal does not run platform
validation until you call `/api/v1/validate` or assign a schedule, so you can
save work in progress freely.

## Unconfirmed deliveries [#unconfirmed]

If a platform times out after Peal sends a publish request, the target moves to
`unconfirmed`. Never retry an `unconfirmed` target blindly: check the platform
first, then call `POST /api/v1/posts/{postId}/targets/{targetId}/confirm`.
```

---

## PealCreative workflow pages

Used under `/peal-creative/**` for non-API web app tasks (workspaces, channels,
composer, calendar, queues, media library, Studio, inbox, analytics, boosts,
approvals).

### Rules

- **Outcome-first, never UI-click narration.** Never write "First look at the
  top-left corner, then click the blue button labeled…". Write the bold
  navigation label directly: "Open **Settings -> API keys** and create a key."
- **Group by user job**, not by internal menu hierarchy.
- **State role requirements once** in a compact line ("Editors and above can
  schedule; Contributors draft only.").
- **Preserve product guardrails (`DESIGN.md`):** never suggest summing organic
  and paid analytics; never imply AI suggestions auto-apply; never instruct
  resending an `unconfirmed` outbound message.

### Template

```mdx
---
title: Schedule with queues
description: Define recurring weekly slots and add posts to the next open time without picking dates by hand.
sidebar:
  icon: calendar-clock
---

A **queue** holds recurring weekly time slots in a workspace time zone. When
you add a post to a queue, Peal assigns it the next free slot automatically.

Editors and above can create and edit queues.

## Create a queue [#create]

<Steps>
  <Step title="Open Queues">
    In the workspace sidebar, open **Queues** and select **New queue**.
  </Step>
  <Step title="Choose time zone and slots">
    Set the queue's time zone and add weekly slots. Daylight saving shifts
    follow the chosen zone's wall clock.
  </Step>
  <Step title="Queue a post">
    In the composer, choose **Next slot** and pick the queue.
  </Step>
</Steps>

## Reshuffle queued posts [#reshuffle]

Select **Reshuffle** on a queue to randomize the order of waiting posts across
their existing slots. Posts already locked to a fixed date stay untouched.
```

---

## PealAPI quickstarts & cookbooks

Used under `/peal-api/**` for developer quickstarts, integration guides, and
multi-step recipes (SDK, CLI, MCP, n8n, webhooks, embedding, inbox, ads,
automations).

### Rules

- **Time to first success under 5 minutes.** Put prerequisites in a short list,
  add a copyable `<Prompt actions={["copy"]}>` for coding agents, and reach a
  verified result in 3–5 numbered `<Steps>`.
- **Synchronized client tabs.** Use `<Tabs syncKey="api-client">` or
  `<CodeGroup>` with consistent tab labels (`TypeScript SDK`, `cURL`, `CLI`) so
  switching tabs on one block switches the whole page without clobbering UI
  workflow tabs.
- **Complete, runnable snippets.** Include imports, realistic synthetic IDs
  (`0190f3a0-0000-7000-8000-00000000a001`), `Idempotency-Key`, and error
  checks. Never use `...` elisions inside runnable examples.

### Template

````mdx
---
title: API quickstart
description: Authenticate with an API key, upload media, schedule a post, and verify its status with the TypeScript SDK or cURL.
sidebar:
  icon: terminal
  order: 2
---

Schedule a post on a connected social account and read back its status in four
requests.

## Prerequisites [#prerequisites]

- A workspace with one active social account connected in **PealCreative**.
- An API key (`PEAL_API_KEY`) with `member:read`, `social-accounts:read`,
  `post:create`, `post:schedule`, and `post:read`.
- Node.js 26+ or Bun (for `@peal-social/sdk`), or `curl`.

<Prompt
  description="Using a coding agent? Give it this prompt."
  actions={["copy"]}
>
  Add Peal scheduling to this project using @peal-social/sdk and PEAL_API_KEY
  from the environment. Check GET /api/v1/workspace, list active accounts from
  GET /api/v1/social-accounts, and ask me to confirm before calling POST
  /api/v1/posts with a schedule and a fresh Idempotency-Key header.
</Prompt>

## 1. Install and configure [#install]

<Tabs syncKey="api-client">
  <Tab title="TypeScript SDK">
```ts
import { createPeal, workspaceGet } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });
const { data, error } = await workspaceGet({ client });

if (error !== undefined) {
throw new Error(`${error.code}: ${error.message}`);
}

console.log(data.name);
````

  </Tab>
  <Tab title="cURL">
```bash
curl https://app.peal.social/api/v1/workspace \
  -H "Authorization: Bearer $PEAL_API_KEY"
```
  </Tab>
</Tabs>

## 2. Schedule a post [#schedule]

Send `Idempotency-Key` on every mutation so retries never duplicate a post.

## Next steps [#next]

- Handle failures and retries in [Errors & reliability](/peal-api/conventions/errors).
- Subscribe to delivery outcomes in [Webhooks](/peal-api/webhooks).

````

---

## API Reference overviews & contract guides

Used for `/peal-api/conventions/**`, `/peal-api/authentication`,
`/peal-api/webhooks/**`, and `/reference` entry pages.

### Rules

- **Open with a contract cheat-sheet table** (<= 8 rows): HTTP headers, timeout
  rules, retry counts, limits, or envelope fields with an explicit **Stable
  (Yes/No)** column where clients branch on fields.
- **Never hand-copy exhaustive catalogs.** Embed or link the output of
  `scripts/generate-references.ts` (error codes, webhook events, CLI flags, MCP
  tools) and `/reference` OpenAPI pages.
- **State exact error codes and recovery actions** (`code`, HTTP status, and
  whether retrying under the same `Idempotency-Key` is safe).

### Template

```mdx
---
title: Webhooks
description: Receive signed HTTPS event deliveries, verify HMAC-SHA256 signatures, and handle retries safely.
sidebar:
  icon: webhook
---

Peal sends signed HTTPS `POST` requests to your endpoint when workspace events
occur. Respond with any `2xx` within 15 seconds, verify the signature against
the raw body, and deduplicate by `webhook-id`.

| Contract rule | Value |
| --- | --- |
| Method & body | `POST`, thin JSON payload (IDs and states only) |
| Timeout | 15 seconds for full response; `3xx` counts as failure |
| Retries | 8 attempts total over ~24 hours (`5s`, `5m`, `30m`, `2h`, `5h`, `8h`, `8h`) |
| Deduplication | `webhook-id` header (matches payload `id`) |
| Signature | HMAC-SHA256 over raw bytes; 24-hour dual-secret window on rotation |
| Limits | 10 endpoints per workspace, 5 custom headers per endpoint |

<Diagram variant="webhook-flow" caption="Signed webhook delivery, dual-secret rotation, and retry flow." />

## Verify a delivery [#verify]

Verify the raw request body before parsing JSON, and reject timestamps outside
your replay window.
````

---

## Changelog entries

Changelog entries are authored once in `packages/peal-site/src/content/changelog/{en,fr}/`
and synced into `packages/peal-docs/docs/changelog/index.mdx` and
`packages/peal-docs/docs/fr/changelog/index.mdx` via `scripts/sync-changelog.ts`.

### Rules

- Use Blume's native `type: changelog` frontmatter and `<Changelog />` entries
  so `/changelog/rss.xml` and `<link rel="alternate" type="application/rss+xml">`
  generate automatically when `DOCS_SITE_URL` is set.
- Lead every item with the concrete change and exact endpoint, SDK method, CLI
  flag, or UI surface — never vague marketing announcements.
- Group items by area (`PealAPI`, `PealCreative`, `Platforms`, `SDK & CLI`,
  `Self-hosting`) and call out any breaking or deprecation change first.

### Template

```mdx
---
title: Changelog
description: Product, API, SDK, CLI, and platform updates for Peal.
type: changelog
sidebar:
  icon: history
---

<Changelog date="2026-12-07" version="2026-12-01" tags={["PealAPI", "SDK"]}>

### PealAPI

- Added `waitForMedia()` to `@peal-social/sdk` so uploads wait for media
  probing without manual polling loops.
- Missing `Peal-Workspace` headers on workspace-scoped routes now return `400`
  with an actionable message instead of `404`.

</Changelog>
```
