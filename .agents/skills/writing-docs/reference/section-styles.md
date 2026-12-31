# Section Style Guides

Peal's site organizes documentation into seven sections in `packages/site/src/lib/docs-nav.ts`, plus editorial collections (`blog` and `changelog`) and root `SELF_HOST.md`. Match the voice and structure of the section you are editing.

## 1. Get Started (`packages/site/src/content/docs/{index,quickstart,agent-quickstart,api-quickstart,concepts,plans-and-limits}.mdx`)

- **Goal:** Orient a new reader in under five minutes across the three entry points: web app, MCP agent, and HTTP API/SDKs.
- **Structure:** Short opening sentence stating the concrete outcome, prerequisites (one sentence), `<StepList>` for quickstarts, and `<Cards>` at the bottom pointing to the next logical guides.
- **Keep concepts canonical:** `concepts.mdx` is the single glossary for Workspace, Connection, Post/Part/Target, Post status, Review batch, Change Sheet, and Who can act. Link to it rather than re-explaining statuses on every page.

## 2. Guides (`packages/site/src/content/docs/guides/*.mdx`)

- **Audience:** People using the Peal web app (founders, marketers, agencies, workspace owners, approvers).
- **Style:**
  - Use the exact bold UI labels from `packages/app` (`**Settings > API Keys**`, `**Save draft**`, `**Send for review**`, `**Next queue slot**`).
  - Lead with the shortcut or navigation path (for example, "Press `C` anywhere in the app to start a post, or open **Publish** and select **New post**.").
  - State what happens on screen after each action, including disabled-button reasons and edge cases (expired tokens, paused accounts, human-only approval gates).
  - Include `<Screenshot>` components captured from `/demo` in both light and dark themes when showing a complex screen.
  - Avoid HTTP method names, aggregate internals, or code snippets unless pointing to the corresponding developer page.

## 3. Platforms (`packages/site/src/content/docs/platforms.mdx`, `packages/site/src/content/docs/platforms/*.mdx`)

- **Audience:** Both app users and API/agent developers checking network-specific limits and options.
- **Style:**
  - Keep quantitative social text and media limits (character counts, file sizes, durations, item limits) inside `{/* generated:... */}` regions managed by `bun run docs:generate` (rate limits are hand-written, and `meta-ads.mdx` and `google-ads.mdx` have no generated regions).
  - Document platform-specific quirks accurately: X link pricing on Peal Cloud vs self-hosted / Bring-Your-Own X App, TikTok `directPost` vs `draftInbox` and live posting-setting checks, non-session human-approval requirements for both YouTube and TikTok Direct Post (`requiresHumanApprovalForTargets` in `packages/domain/src/publishing/Post.aggregate.ts`), YouTube COPPA/visibility rules, Instagram Stories/Reels/carousels, Threads places, Meta Ads vs Google Ads Change Sheets.
  - Show exact `options` payloads for platform-specific API fields and confirm every field exists in `packages/shared/src/TargetOptions.ts`.

## 4. Agents (`packages/site/src/content/docs/mcp.mdx`, `packages/site/src/content/docs/agents/*.mdx`)

- **Audience:** Users and teams connecting Claude, Cursor, Codex, VS Code, Grok Bot, Muse, or custom MCP clients.
- **Style:**
  - Show the exact MCP URL (`https://api.peal.social/api/mcp`) and note that self-hosted instances use `<your-url>/api/mcp`.
  - State human-only boundaries clearly using `<Callout tone="ai">`: MCP agents cannot approve ad changes, raise spend caps, connect accounts, manage billing, or delete workspaces, regardless of prompt instructions. When discussing API keys, include the documented `agents/permissions.mdx` exception: a `workspace:write` API key can still connect Bluesky via app password and create customer connect links.
  - Leave generated tool catalogs inside `{/* generated:... */}` blocks; do not hand-maintain tool tables.
  - When updating behavioral advice for agents, also check `packages/skills/skills/peal/references/*.md`.

## 5. Developers (`packages/site/src/content/docs/sdk-and-api.mdx`, `packages/site/src/content/docs/developers/*.mdx`)

- **Audience:** Engineers integrating with the HTTP API, TypeScript SDK (`@peal-social/sdk`), Python SDK (`peal-social`), CLI (`@peal-social/cli`), Standard Webhooks, SSE `/watch`, n8n, or Make.
- **Style:**
  - Show `<CodeGroup>` with TypeScript, Python, and cURL (and CLI when relevant) using synthetic Northstar IDs (`ws_northstar`, `post_winter_blend`, `post_winter_menu`, `conn_li_northstar`).
  - Use camelCase options/methods in TypeScript (`new PealClient()`, `peal.posts.create(...)`, `abortSignal`) and snake_case keys/methods in Python (`Peal()`, `client.posts.create(...)`, `workspace_id`).
  - Never show API key examples for browser-session-only endpoints (such as `/v1/ApproveAdChange`); explicitly state that a signed-in workspace owner must perform the action.
  - Link directly to `/docs/api-reference/<group>/<operation>` and `/docs/developers/errors#<lowercase-heading-slug>` (for example, `#postoptionnotsent`; shared headings join their codes as in `#notsignedin-unauthorized` or `#humansessionrequired-human_session_required`).

## 6. API Reference (`api-reference` in `packages/site/src/lib/docs-nav.ts`)

- **Audience:** Engineers looking up exact HTTP routes, parameters, scopes, and responses.
- **Style:** Generated directly from `packages/sdk/fern/openapi/openapi.json` (no MDX files to hand-edit). To change API Reference pages, update the domain/HTTP contract and run `bun run openapi:export` + `bun run fern:check`.

## 7. Self-Hosting (`packages/site/src/content/docs/self-hosting.mdx`, `packages/site/src/content/docs/self-hosting/*.mdx`, and `SELF_HOST.md`)

- **Audience:** Operators running Peal's 2-container Docker Compose stack (app + PostgreSQL 18).
- **Style:**
  - Keep `SELF_HOST.md` and `packages/site/src/content/docs/self-hosting.mdx` consistent on required secrets, `docker-compose.yaml`, and `./update.sh` (SLSA provenance verification via Cosign).
  - Never duplicate the full environment variable reference by hand; link to `/docs/environment-variables`, which `bun run docs:generate` builds from `ServerConfig.ts`, CLI & SDK sources, `docker-compose.yaml`, and `packages/stacks/src/*` (add any new variable's description to its catalog in `packages/utils/src/generate-docs.ts`).
  - Clearly distinguish Peal Cloud behavior from self-hosted behavior (no Peal Cloud operator legal footer on self-hosted emails, operator-supplied platform OAuth apps, self-managed backups).

## Blog and Changelog (`packages/site/src/content/blog/*.mdx`, `packages/site/src/content/changelog/*.mdx`)

- **Blog:** Concrete engineering or product writing grounded in what Peal actually ships. Valid `authors` from `packages/site/src/content/authors.json`, valid `visual` key, zero competitor names, zero buzzword hype.
- **Changelog:** Follow `.agents/skills/writing-releases/SKILL.md` for release framing, frontmatter schema, `minorGroups`, and upgrade notes.
