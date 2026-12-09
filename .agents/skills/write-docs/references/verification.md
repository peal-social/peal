# Verification & Visual Review Protocol

Every endpoint, SDK method, CLI flag, MCP tool, webhook event, error code, and
environment variable in `packages/peal-docs/` must be checked against its
source of truth in this repository before it ships.

## Source-truth map

Never write API facts from memory or from an older doc page. Read the canonical
file first:

| Documentation claim                                                              | Canonical source file(s) in repo                                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP `/api/v1/*` routes, schemas, headers, OpenAPI 3.1                           | `packages/peal-contract/src/PublicApi.ts`, `packages/peal-contract/src/*Group.ts`, `packages/peal-contract/out/openapi.json`                                                                                             |
| Error envelope, HTTP statuses, `code` / `_tag` catalog                           | `packages/peal-contract/src/Errors.ts`, `packages/peal-contract/src/ErrorCodes.ts`, `packages/peal-contract/src/ErrorCatalogue.ts`                                                                                       |
| Webhook event types, payload shape, signing, emitters                            | `packages/peal-contract/src/WebhooksGroup.ts`, `packages/peal-domain/shared/src/WebhookEvents.ts`, `packages/peal-domain/webhooks/src/Event/Samples.ts` and `Body.ts`, and `packages/peal-server/src/*/Announcements.ts` |
| TypeScript SDK exports, helpers (`createPeal`, `paginate`, `waitForMedia`, etc.) | `packages/peal-sdk/src/index.ts` (what the package exports). Client methods follow the operationIds of `packages/peal-contract/out/openapi.json`: `posts.create` is `peal.posts.create`                                  |
| CLI subcommands, flags, exit behavior                                            | `packages/peal-cli/src/Peal.ts`, `packages/peal-cli/src/HelpPages.ts`, `packages/peal-cli/out/help.txt`                                                                                                                  |
| MCP tool names, annotations, core vs `full` tiers                                | `packages/peal-mcp/src/ToolCatalog.ts`, `packages/peal-mcp/src/ProviderPolicy.ts`, `packages/peal-mcp/out/tools.json`                                                                                                    |
| n8n node operations & triggers                                                   | `packages/peal-n8n/nodes/Peal/`, `packages/peal-n8n/nodes/PealTrigger/`                                                                                                                                                  |
| Supported social, messaging, website & ad platforms                              | `packages/peal-contract/src/platform.ts`, `packages/peal-contract/src/ad-network.ts`, `packages/peal-server/src/Ads/NetworkCapabilities.ts`                                                                              |
| Platform limits, pricing, and retention template vars                            | `packages/peal-docs/platform-variables.ts`, `pricing-variables.ts`, `retention-variables.ts`                                                                                                                             |
| Auth (OIDC SSO, Google Sign-In, TOTP 2FA, OAuth 2.1, Partner API)                | `packages/peal-server/src/Auth/AuthOptions.ts`, `AuthSettings.ts`, `packages/peal-server/src/Access/PartnerRoutes.ts`                                                                                                    |
| Environment variables & defaults                                                 | `Config.*` declarations in `packages/peal-server/src/**`, `packages/peal-docs/blume.config.ts`, verified against `environment-variables.mdx`                                                                             |
| Peal Studio & web app capabilities                                               | `packages/peal-web/src/studio/`, `packages/peal-domain/assistant/src/Generation/Studio.aggregate.ts`                                                                                                                     |

## Contract & generator commands

When contract or generated doc artifacts change, regenerate in order:

```sh
bun nx run peal-contract:generate
bun nx run peal-sdk:generate
```

When the Peal docs generator scripts exist under `packages/peal-docs/scripts/`,
verify they are clean (no drift):

```sh
bun packages/peal-docs/scripts/generate-references.ts --check
bun packages/peal-docs/scripts/generate-llms.ts --check
bun packages/peal-docs/scripts/sync-changelog.ts --check
```

## Full CI validation suite

Run the skill's bundled link & docs validator from the repo root:

```sh
.agents/skills/write-docs/scripts/check-links.sh
```

It runs:

1. `blume validate --strict` (broken internal links, anchors, frontmatter, `public/` links)
2. `blume check --strict --isolated` (Astro/MDX/TS type checking)
3. `bun test scripts` inside `packages/peal-docs/` (redirects, samples, external-docs, seo-guardrails, env-vars, rss-and-llms)
   - `redirects.test.ts` (exact destinations, zero chains, zero wildcards)
   - `samples.test.ts` (TypeScript SDK symbols, `curl` `/api/v1/*`, CLI flags, MCP tools)
   - `external-docs.test.ts` (`peal-contract` `docsLink()` targets exist)
   - `seo-guardrails.test.ts` (titles, descriptions, metadata)
   - `env-vars.test.ts` & `rss-and-llms.test.ts` (when present)
4. Rejected meta-prose sweep over `packages/peal-docs/docs/`.

Then build with an explicit `DOCS_SITE_URL` so Blume emits `/changelog/rss.xml`
and absolute `llms.txt` URLs, and validate the build output:

```sh
DOCS_SITE_URL=http://localhost:4322 bun nx run peal-docs:build
node .agents/skills/write-docs/scripts/check-llms-and-rss.mjs \
  --dist packages/peal-docs/dist
```

Finally run repository-wide checks before committing:

```sh
bun run check
bun run typecheck
```

## Bulk-edit & editorial sweep checks

After any multi-file edit, verify these common failure modes before building:

- **Hard-wrapped prose:** deleting to end-of-line leaves broken fragments on
  the next line. Inspect `git diff` line by line.
- **Imports and frontmatter:** keep MDX imports immediately after the closing
  `---` frontmatter fence, never inside a fenced code block.
- **Meta-prose & fluff sweep:**
  ```sh
  grep -rnE "This page (introduces|covers|explains|starts)|In this (guide|page),? we|rest of this page|seamlessly|effortlessly|best-in-class" \
    packages/peal-docs/docs --include="*.mdx"
  ```
- **Public-repo zero-competitor guardrail (`AGENTS.md`):** confirm no competing
  product or company name appears anywhere in `packages/peal-docs/` or
  `.agents/`.
- **Inline lint suppression ban (`AGENTS.md`):** confirm zero inline lint or
  type-checker suppression comments were added.

## 4-mode visual & diagram review protocol

Peal docs ship dual light/dark themes across desktop and mobile viewports.
Passing tests are necessary, not sufficient — inspect the rendered pages.

1. Start the local docs dev server (port `4322`) with `DOCS_SITE_URL` set:
   ```sh
   DOCS_SITE_URL=http://localhost:4322 bun nx run peal-docs:dev
   ```
2. Capture 4-mode screenshots (`1440x900` & `390x844` × light & dark) and a
   combined contact sheet:
   ```sh
   .agents/skills/write-docs/scripts/screenshot.sh \
     --out /tmp/peal-docs-shots \
     / /peal-creative /peal-api /peal-api/quickstart /changelog
   ```
   Open `/tmp/peal-docs-shots/contact-sheet.png` and inspect typography, card
   borders, code block contrast, table overflow, and mobile nav layout in all
   four modes.
3. Verify every rendered `<blume-mermaid>` and custom `<Diagram>` SVG across
   all four modes:
   ```sh
   node .agents/skills/write-docs/scripts/diagram-check.mjs \
     --base-url http://localhost:4322 \
     --out /tmp/peal-docs-diagrams \
     --all
   ```
   `diagram-check.mjs` fails on zero-size or missing SVGs, horizontal overflow
   at desktop or `390px` mobile, clipped or overlapping SVG text labels, and
   broken dark-mode surface/ink colors, and outputs `/tmp/peal-docs-diagrams/diagram-sheet.png`
   for visual inspection.
4. For live-server AI-readiness verification (including `Accept: text/markdown`
   content negotiation), run:
   ```sh
   node .agents/skills/write-docs/scripts/check-llms-and-rss.mjs \
     --url http://localhost:4322
   ```
