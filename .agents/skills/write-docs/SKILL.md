---
name: write-docs
description: >-
  Write, rewrite, prune, or audit Peal documentation in packages/peal-docs/
  at the house quality bar — grounded in repository source truth, structured
  into the five-section IA (Overview, PealCreative, PealAPI, API Reference,
  Changelog + RSS), mirrored in EN and FR, backed by single-source generators,
  and verified visually across desktop and mobile in light and dark modes.
  Use for "write docs for X", "update Peal docs", "rewrite the guides",
  "add a changelog entry", "audit peal-docs", or any docs change.
---

# Write Peal Documentation (`write-docs`)

Peal's documentation exists to get readers to a verified outcome in as few
words as possible. Every sentence must earn its keep against the source code
and against real customer tasks. Never document what the product can make
self-evident, never hand-maintain lists that belong to a generator, and never
publish a claim you have not verified in this repository.

You own the handwritten MDX pages under `packages/peal-docs/docs/` (both EN
and FR), section navigation (`meta.$.ts`), redirects (`redirects.ts`), and
documentation scripts/generators when asked. **Never hand-edit generated OpenAPI
reference pages** — those come from `packages/peal-contract/out/openapi.json`
via `bun nx run peal-contract:generate` and `packages/peal-docs/overlays/public.yaml`.

## The 5-section IA contract

Every page belongs to exactly one top-level tab in `packages/peal-docs/blume.config.ts`:

| Section           | Base path        | Audience & scope                                                                                                                                                                      | Exemplar shape                                                                                                   |
| ----------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Overview**      | `/`              | What Peal does, platform capabilities matrix, path chooser, glossary, security & privacy overview, self-hosting architecture                                                          | [Hub](references/page-shapes.md#section-hubs) & [Concept](references/page-shapes.md#mental-model--concept-pages) |
| **PealCreative**  | `/peal-creative` | No-code web app workflows: workspaces, connecting channels, composer/drafts/calendar/queues, media library & Studio, inbox/analytics/boosts UI, approvals                             | [PealCreative workflow](references/page-shapes.md#peal-creative-workflow-pages)                                  |
| **PealAPI**       | `/peal-api`      | Developers & AI agents: API quickstart, auth & OAuth 2.1, TypeScript SDK, CLI, MCP, n8n, webhooks, multi-tenant embedding & BYO OAuth apps, domain cookbooks, reliability conventions | [PealAPI quickstart & cookbook](references/page-shapes.md#peal-api-quickstarts--cookbooks)                       |
| **API Reference** | `/reference`     | Generated OpenAPI 3.1 endpoint reference (44 tags, 300+ paths) plus thin overview/auth/error/webhook contract pointers                                                                | [API Reference & contract guide](references/page-shapes.md#api-reference-overviews--contract-guides)             |
| **Changelog**     | `/changelog`     | Chronological product & API releases (`type: changelog`, `<Changelog />`, synced from `packages/peal-site/src/content/changelog/{en,fr}`) + `/changelog/rss.xml`                      | [Changelog entry](references/page-shapes.md#changelog-entries)                                                   |

A concept lives in **one** section and is linked from everywhere else. Never
duplicate a PealAPI guide inside PealCreative or repeat Overview definitions
inside a cookbook.

## Decision tree: Delete, generate, or fix the product before writing prose

Before opening an `.mdx` file, classify the work into one of five buckets:

1. **Duplicate or self-evident UI prose** -> **Delete it.** If a screen label
   explains itself ("Click Save to save"), or two pages cover the same topic,
   cut the prose and redirect the removed URL in `packages/peal-docs/redirects.ts`.
2. **Enumerable catalog or schema list** -> **Generate it.** Error codes,
   webhook event catalogs, CLI subcommands/flags, MCP tools, OpenAPI endpoints,
   platform limits, pricing, and retention windows belong to single-source
   generators (`ErrorCatalogue.ts`, `peal-domain/webhooks`, `peal-cli/out/help.txt`,
   `peal-mcp/out/tools.json`, `platform-variables.ts`, `pricing-variables.ts`,
   `retention-variables.ts`). Never hand-copy them into Markdown tables.
3. **Prose patching a product, API, or SDK rough edge** -> **Fix the product
   first.** If you are about to write a 15-line workaround for an ambiguous
   error code, a missing SDK helper, or a confusing flag, fix `peal-contract`,
   `peal-server`, `peal-sdk`, or `peal-cli` (or file the exact issue if out of
   scope) so the workaround paragraph never needs to exist.
4. **Stale or code-contradicted documentation** -> **Verify against code and
   correct or delete.** Never assume existing docs are right; read the contract,
   handlers, and domain code first.
5. **Irreducible mental-model or end-to-end workflow value** -> **Write or
   tighten it.** Keep only what helps a reader connect concepts, choose the
   right flow, avoid irreversible mistakes, or wire multi-step integrations.

### Empirical prune rule

Handwritten guides must prove their value under blinded customer-task testing:

- Keep a handwritten guide only if it is opened in at least 2 of 3 passing runs
  AND the full-docs condition beats the minimal-docs baseline (short quickstart
  - generated OpenAPI reference + CLI `--help`/runtime errors) by **>= 20%** on
    task completion rate, failed attempts, or penalized tool calls / wall time,
    with **zero regressions**.
- Otherwise prune or merge the guide into the nearest hub, or move the
  guidance into OpenAPI descriptions / runtime error messages.
- **Exempt from auto-pruning:** legal, privacy, and retention disclosures;
  Changelog + RSS; EN & FR `environment-variables.mdx`; auto-generated
  references; and quarantined operational/platform/UI guides not yet exercised
  by an eval task.

## End-to-end workflow

1. **Verify source truth first.** Read the canonical code before drafting
   anything (see [verification](references/verification.md#source-truth-map)).
   Confirm what ships today, what is gated behind an env flag, and what does
   not exist yet.
2. **Triage and pick the page shape.** Apply the 5-bucket decision tree above,
   then pick the matching template and word-count budget from
   [page shapes](references/page-shapes.md).
3. **Propose framing on large changes.** When adding a section, renaming tabs,
   or restructuring more than 3 pages, outline the proposed titles, URLs,
   sidebar diff, and redirect table before bulk editing.
4. **Draft in EN and FR in lockstep.** Follow [voice](references/voice.md) for
   both locales. Pin English `[#anchor-id]` tags on translated headings so
   cross-links never break across locales. Run `bun scripts/french-typography.ts`
   on every French edit.
5. **Verify every snippet and claim.** Check every endpoint path, HTTP status,
   error code, SDK function name, CLI flag, MCP tool name, webhook event, and
   env var against source code. Use synthetic data only (`example.com`, `acme`,
   `Spring Studio`, `0190f3a0-...` UUIDv7s).
6. **Wire structure, generators, redirects, and AI endpoints.** Update
   `meta.$.ts`, `blume.config.ts`, `redirects.ts`, and
   `packages/peal-contract/src/docs-link.ts` if any URL moved or disappeared.
   Run the single-source generators (`generate-references.ts`,
   `generate-llms.ts`, `sync-changelog.ts`) as detailed in
   [structure](references/structure.md).
7. **Add diagrams only on purpose.** Draw a diagram only when a state machine,
   lifecycle, auth/webhook boundary, or multi-tenant flow would otherwise be
   misunderstood. Style strictly with Peal CSS tokens and register a clean
   Markdown/Mermaid fallback in `agents.markdownComponents`.
8. **Run automated checks and 4-mode visual inspection.**
   - Run `.agents/skills/write-docs/scripts/check-links.sh`.
   - Build with `DOCS_SITE_URL=http://localhost:4322 bun nx run peal-docs:build`
     and run `.agents/skills/write-docs/scripts/check-llms-and-rss.mjs`.
   - Start `DOCS_SITE_URL=http://localhost:4322 bun nx run peal-docs:dev` (port
     `4322`) and capture 4-mode screenshots (`1440x900` & `390x844` × light &
     dark) via `.agents/skills/write-docs/scripts/screenshot.sh`, plus run
     `.agents/skills/write-docs/scripts/diagram-check.mjs` on every page with a
     diagram. Inspect the generated contact sheet before reporting done.
9. **Iterate and codify review rules.** When review catches a repeated flaw,
   sweep the whole `packages/peal-docs/docs/` tree for the same pattern and add
   the rule to `## Rules that came from review` below.

## Rules that came from review

Each rule prevents a failure mode already caught in Peal's docs. Do not repeat
them.

- **Public repo — never name other products or companies.** `AGENTS.md` forbids
  naming any competing product or vendor anywhere in committed repository files
  (docs, skills, code comments, tests, or commit messages). Use synthetic names
  only (`example.com`, `acme`, `Spring Studio`).
- **Never hand-maintain generated catalogs.** Error codes (`ErrorCatalogue.ts`),
  webhook events (`peal-domain/webhooks`), CLI commands/flags
  (`peal-cli/out/help.txt`), and MCP tools (`peal-mcp/out/tools.json`) drifted
  repeatedly when edited by hand (e.g. 119 missing error codes, 9 missing
  webhook events). Always update the generator or source JSDoc/annotations.
- **Check actual event emitters before documenting a webhook event.** Enum
  entries in `WebhooksGroup.ts` can exist before any server handler emits them,
  and runtime payload fields like `workspaceExternalId` may still be `null` in
  `packages/peal-domain/webhooks/src/Event/Body.ts`. Verify emitters in
  `packages/peal-server/src/*/Announcements.ts` before claiming an event fires.
- **Verify `/api/v1/*` coverage in `PublicApi.ts` before saying an API is
  missing.** Prior docs claimed inbox, analytics, ads, and webhook management
  lacked `/api/v1` endpoints long after 240+ operations had shipped. Check
  `packages/peal-contract/src/PublicApi.ts` and `out/openapi.json` first.
- **Verify `Idempotency-Key` behavior in server code.** Payload reuse under the
  same key returns `409 idempotency_key_reused` across mutations; never claim
  only create endpoints enforce payload matching without checking
  `Idempotency.ts`.
- **Keep EN and FR in 1:1 parity and run French typography.** Every
  `docs/<path>.mdx` requires `docs/fr/<path>.mdx` (`parity.test.ts`), every new
  env var must appear in both EN and FR `environment-variables.mdx`
  (`AGENTS.md`), and `bun scripts/french-typography.ts --check` must pass.
- **Every moved or deleted URL needs an exact redirect and contract link
  update.** Add both EN and FR exact entries to `packages/peal-docs/redirects.ts`
  (zero chains, zero wildcards — `redirects.test.ts`) and update any matching
  `docsLink()` path in `packages/peal-contract/src/docs-link.ts`
  (`external-docs.test.ts`).
- **Never hardcode platform limits, pricing, or retention windows.** Always use
  Blume template variables (`{{platform-*}}`, `{{pricing-*}}`,
  `{{retention-*}}`) sourced from `platform-variables.ts`,
  `pricing-variables.ts`, and `retention-variables.ts`.
- **Never claim features Peal does not ship.** Verify before writing: Peal
  ships one official SDK (TypeScript `@peal-social/sdk`), OIDC SSO + Google
  Sign-In + TOTP 2FA (no SAML or SCIM), n8n integration, API v1 only, and
  WhatsApp as an inbox-only messaging channel (no feed posting).
- **Never add inline lint suppressions.** Fix the underlying code or prose
  instead (`AGENTS.md`).
- **Blume RSS only emits when `DOCS_SITE_URL` is set.** Always pass
  `DOCS_SITE_URL=http://localhost:4322` (or the target origin) when building or
  testing `/changelog/rss.xml` and `llms.txt` locally.
- **Verify both light and dark themes at desktop and mobile widths.** Peal docs
  ship dual themes (`DESIGN.md`); a diagram or table that looks fine in light
  mode can fail contrast or clip in dark mode or at `390px`.
- **Enforce dark-mode solid CTA contrast (`>= 4.5:1` WCAG AA).** Keep
  `--blume-accent-foreground` on `var(--brand)` (and any solid accent button or
  badge) at `>= 4.5:1` contrast in both light and dark themes; never drop dark
  mode solid CTAs below AA.
- **Scale SVG `<Diagram>` components responsively without overlapping labels.**
  Never set a fixed `min-width` on diagram SVGs, render edge labels after nodes
  with pill backdrops so strokes and boxes never collide with text, and verify
  every diagram with `diagram-check.mjs --all`.
- **Keep `quickstart.mdx` <= 450 prose words and focus handwritten guides on
  irreducible contracts.** Blinded evals showed compact quickstarts paired with
  clean SDK/API ergonomics deliver the fastest zero-error onboarding; invest
  handwritten prose in non-OpenAPI routes (`/api/partner/*`), security
  protocols (Standard Webhooks HMAC + dual-secret rotation), and state or
  idempotency contracts rather than restating OpenAPI schemas.

## When you finish

Before posting or opening a PR:

1. Run `.agents/skills/write-docs/scripts/check-links.sh`.
2. Build with `DOCS_SITE_URL=http://localhost:4322` and run
   `.agents/skills/write-docs/scripts/check-llms-and-rss.mjs`.
3. Capture 4-mode screenshots (`screenshot.sh`) and run `diagram-check.mjs` on
   changed pages; inspect the resulting contact sheets visually.
4. Run `bun run check` and `bun run typecheck` from the repository root.
5. Report what changed, which claims were verified against which source files,
   and every check command that passed.
