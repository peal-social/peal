---
name: writing-tutorials
description: "Creates verified Peal tutorials and integration guides in two phases: Phase 1 builds and verifies the real workflow or integration against Peal's live OpenAPI contract, local dev server, or `/demo` workspace; Phase 2 writes the Astro 7 MDX documentation page under `packages/site/src/content/docs/{guides,developers,agents}/` and registers it in nav and art. Use when authoring a new Peal app guide, SDK/API/CLI/webhook/SSE tutorial, MCP agent guide, or third-party automation guide (n8n, Make, Zapier)."
---

# Writing Peal Tutorials

Creates verified, task-oriented tutorials for Peal in two explicit phases so every command, payload, and UI step is proven against the real product before a single paragraph of MDX is written.

## Two-Phase Approach

- **Phase 1 (Build & Verify):** Gather requirements -> inspect Peal's real OpenAPI contract / UI / MCP tools -> build and verify the working workflow or integration -> test every command and snippet with synthetic Northstar data -> get explicit user confirmation.
- **Phase 2 (Write & Validate):** Load `writing-docs` and `peal-docs` -> map steps in dependency order -> write the Astro 7 MDX tutorial with `<StepList>`, `<CodeGroup>` / `<CodeTabs>`, and first-use concept definitions -> register in `docs-nav.ts` and `docs-art.json` -> run full site and docs validation.

> **CRITICAL:** Never execute both phases in one turn without explicit user confirmation between Phase 1 and Phase 2. Finish Phase 1, report verified results, and wait for the user to confirm before writing the MDX page.

## Load Reference Files When Needed

> **Load at least one reference file before proceeding.**

| Task                                         | Load                                                                                                                                                                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting Phase 1 (build and verify)          | [reference/building-phase.md](reference/building-phase.md)                                                                                                                                               |
| Starting Phase 2 (write and validate MDX)    | [reference/writing-phase.md](reference/writing-phase.md) + [reference/tutorial-conventions.md](reference/tutorial-conventions.md) + [reference/concept-definitions.md](reference/concept-definitions.md) |
| Astro 7 MDX tutorial structure and templates | [reference/tutorial-conventions.md](reference/tutorial-conventions.md)                                                                                                                                   |
| Canonical first-use Peal concept definitions | [reference/concept-definitions.md](reference/concept-definitions.md)                                                                                                                                     |

## Quick Reference

### File Locations

| Tutorial type                                                                        | Content path                                           | Registration files                                                          |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------- |
| App / workflow guide (UI, publishing, approvals, ads, Zapier)                        | `packages/site/src/content/docs/guides/<name>.mdx`     | `packages/site/src/lib/docs-nav.ts` + `packages/site/src/lib/docs-art.json` |
| Developer / integration tutorial (API, TS/Python SDK, CLI, webhooks, SSE, n8n, Make) | `packages/site/src/content/docs/developers/<name>.mdx` | `packages/site/src/lib/docs-nav.ts` + `packages/site/src/lib/docs-art.json` |
| Agent / MCP tutorial                                                                 | `packages/site/src/content/docs/agents/<name>.mdx`     | `packages/site/src/lib/docs-nav.ts` + `packages/site/src/lib/docs-art.json` |

### Companion Skills to Load in Phase 2

- `.agents/skills/writing-docs/SKILL.md` (Astro 7 MDX components, snippet checks, prose standards)
- `.agents/skills/peal-docs/SKILL.md` (`sources:` frontmatter, `bun run docs:check`, `bun run docs:impact`)
- `humanizer` skill (if available, to polish new prose)

## Common Mistakes

- [ ] Writing documentation before verifying the endpoints, fields, CLI commands, or UI flow in Phase 1
- [ ] Running Phase 1 and Phase 2 in the same turn without user confirmation
- [ ] Inventing API paths, JSON keys, or SDK methods instead of checking `packages/sdk/fern/openapi/openapi.json`
- [ ] Showing API key snippets for browser-session-only actions (such as approving ad Change Sheets or calling `connections.connect`)
- [ ] Repeating a concept definition in multiple steps instead of defining it once on first use
- [ ] Adding `# H1` in the MDX body or omitting the trailing period on frontmatter `description`
- [ ] Using multiline template literals inside `<CodeTabs tabs={[...]}>` JSX props (use `["..."].join("\n")` arrays)
- [ ] Forgetting to register the new page in `packages/site/src/lib/docs-nav.ts` and `packages/site/src/lib/docs-art.json`
- [ ] Leaving temporary draft files behind in the repo root or scratch folder
- [ ] Using real customer data or naming competitors instead of using synthetic Northstar fixtures (`ws_northstar`, `post_winter_blend`, `conn_li_northstar`)

> Adapted from [medusajs/medusa](https://github.com/medusajs/medusa) under the MIT License (see [LICENSE](LICENSE)).
