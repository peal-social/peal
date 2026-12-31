# When to Document a Change

Use this decision tree alongside `.agents/skills/peal-docs/SKILL.md` (which owns fact verification against source code, `bun run docs:generate`, `bun run docs:impact`, `sources:` globs, and `Docs-Reviewed:` commit trailers) to decide which documentation and non-doc surfaces to update.

---

## Decision Tree

### Always document (and run `bun run docs:generate` first)

- **New or changed HTTP endpoint, payload field, error code, or auth scope** (`packages/domain/`, `packages/server/src/http/`, `packages/shared/`):
  - Re-export OpenAPI (`bun run openapi:export` + `bun run fern:check`).
  - Update the relevant `packages/site/src/content/docs/developers/*.mdx` page and `packages/site/src/content/docs/concepts.mdx` if status values or core models changed.
- **New or changed social or ad network rule, text/media limit, or platform option** (`packages/shared/src/PostText.ts`, `packages/shared/src/TargetOptions.ts`, `packages/shared/src/Platforms.ts`, `packages/server/src/adapters/`):
  - Run `bun run docs:generate` to update generated social text and media limit tables.
  - Update the matching page under `packages/site/src/content/docs/platforms/<network>.mdx` (and `platforms.mdx` when overview prose changes) plus `packages/skills/skills/peal/references/publishing-rules.md` or `ads-safety.md`.
- **New or changed MCP tool, scope, role, or human-only boundary** (`packages/domain/src/Apis.api.ts`, `packages/shared/src/Roles.ts`, `packages/domain/src/shared/Authorization.ts`, `packages/server/src/mcp/`, `packages/server/src/auth/OAuthGrants.ts`):
  - Run `bun run docs:generate` (regenerates MCP tool lists and `packages/skills/skills/peal/SKILL.md`).
  - Update `packages/site/src/content/docs/mcp.mdx`, `packages/site/src/content/docs/agent-quickstart.mdx`, `packages/site/src/content/docs/agents/*.mdx`, or `packages/site/src/content/docs/developers/authentication.mdx` when setup, scopes, or safety rules change; for role changes, also update `packages/site/src/content/docs/guides/team-and-roles.mdx` and `packages/site/src/content/docs/concepts.mdx`.
- **New or changed web app screen, button label, keyboard shortcut, or workflow** (`packages/app/src/features/`):
  - Update the matching guide under `packages/site/src/content/docs/guides/*.mdx`.
  - If a documented screen changed visually, retake both `-light.webp` and `-dark.webp` screenshots from `/demo` into `packages/site/public/docs/screenshots/`.
- **New or changed CLI subcommand or flag** (`packages/cli/src/`):
  - Update `packages/site/src/content/docs/developers/cli.mdx` and any quickstart or guide invoking that command.
- **New or changed environment variable or container topology** (`packages/server/src/config/ServerConfig.ts`, `docker-compose.yaml`, `update.sh`, `packages/stacks/src/*`):
  - Add any new variable's description to its catalog in `packages/utils/src/generate-docs.ts` and run `bun run docs:generate` (updates `packages/site/src/content/docs/environment-variables.mdx`).
  - Update `SELF_HOST.md`, `packages/site/src/content/docs/self-hosting.mdx`, and `packages/site/src/content/docs/self-hosting/*.mdx` when setup, required secrets, platform app registration, backup, or upgrade steps change.
- **New or changed webhook event or delivery behavior** (`packages/shared/src/WebhookEvents.ts`, `packages/domain/src/**/*Webhooks.policy.ts`, `packages/server/src/workers/Webhook*.ts`):
  - Run `bun run docs:generate` and update `packages/site/src/content/docs/developers/webhooks.mdx`.
- **New or changed SSE `/watch` stream or request limits** (`packages/server/src/http/PealHttpServer.ts`, `packages/server/src/http/RequestLimits.ts`):
  - Update `packages/site/src/content/docs/developers/live-updates.mdx`, `packages/site/src/content/docs/developers/requests-and-retries.mdx`, and `packages/site/src/content/docs/developers/errors.mdx` when stream or limit behavior changes.
- **New or changed plan limits, pricing, or billing behavior** (`packages/shared/src/Pricing.ts`, `packages/domain/src/billing/`, `packages/server/src/billing/`, `packages/server/src/http/BillingRoutes.ts`):
  - Run `bun run docs:generate` and check `packages/site/src/content/docs/plans-and-limits.mdx`, `packages/site/src/content/docs/guides/billing.mdx`, `packages/site/src/content/docs/guides/x-links-and-costs.mdx`, `packages/site/src/lib/marketing-data.ts`, and `packages/site/src/pages/pricing.astro`.

### Skip hand-written doc edits (acknowledge with `Docs-Reviewed:` when `docs:impact` flags a file)

- Pure internal refactor with identical UI, API, CLI, MCP, and runtime behavior
- Bug fix that restores already-documented behavior (unless a page had a "not yet" or workaround note you just closed; always remove stale caveats)
- Test-only, CI-only, lint-only, or internal tooling changes (`packages/e2e`, `packages/oxlint`, `packages/utils`)
- Internal `packages/stacks` deployment edits that do not change self-hosting or user-visible behavior

Follow `.agents/skills/peal-docs/SKILL.md` for `Docs-Reviewed:` trailers on docs pages.

---

## Non-Doc Drift Rules (`DRIFT_RULES` in `packages/utils/src/drift-scope.ts`)

Beyond docs frontmatter `sources:`, `bun run docs:impact` also enforces `DRIFT_RULES` for public non-doc files that restate facts from code:

| Changed source file                              | Candidate non-doc files flagged by `docs:impact`                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `packages/domain/src/Apis.api.ts`                | `packages/skills/skills/peal/SKILL.md`                                                                  |
| `packages/shared/src/Pricing.ts`                 | `packages/site/src/lib/marketing-data.ts`, `packages/site/src/pages/pricing.astro`                      |
| `packages/shared/src/PostText.ts`                | `packages/site/src/lib/marketing-data.ts`, `packages/skills/skills/peal/references/publishing-rules.md` |
| `docker-compose.yaml`, `Dockerfile`, `update.sh` | `SELF_HOST.md`                                                                                          |
| `packages/server/src/http/oauth/descriptors.ts`  | `packages/site/src/pages/index.astro`, `packages/site/src/pages/legal/privacy-policy.astro`             |

For non-doc files flagged by `DRIFT_RULES`, `Docs-Reviewed:` trailers must use their full repo path (for example, `Docs-Reviewed: packages/site/src/pages/pricing.astro: internal refactor, displayed prices unchanged`).

---

## Package-to-Surface Map

| Changed package   | Primary docs surfaces to check                                                                                                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/app`    | `packages/site/src/content/docs/guides/*.mdx`, `quickstart.mdx`, `mcp.mdx`, `/demo` screenshots                                                                                                                                           |
| `packages/domain` | `concepts.mdx`, `developers/*.mdx`, `guides/*.mdx`, `agents/*.mdx`, `plans-and-limits.mdx`, OpenAPI (`openapi:export`)                                                                                                                    |
| `packages/server` | `developers/*.mdx`, `guides/*.mdx`, `platforms.mdx`, `platforms/*.mdx`, `mcp.mdx`, `quickstart.mdx`, `agent-quickstart.mdx`, `plans-and-limits.mdx`, `self-hosting.mdx`, `self-hosting/*.mdx`, `SELF_HOST.md`, `docs:generate`            |
| `packages/shared` | `concepts.mdx`, `platforms.mdx`, `platforms/*.mdx`, `developers/*.mdx`, `agents/permissions.mdx`, `guides/{team-and-roles,x-links-and-costs}.mdx`, `plans-and-limits.mdx`, `packages/skills/skills/peal/references/*.md`, `docs:generate` |
| `packages/sdk`    | `api-quickstart.mdx`, `sdk-and-api.mdx`, `developers/{typescript,python,webhooks,live-updates}.mdx`                                                                                                                                       |
| `packages/cli`    | `developers/cli.mdx`, `sdk-and-api.mdx`, `quickstart.mdx`                                                                                                                                                                                 |
| `packages/skills` | `agents/skill.mdx` (sources `README.md` and `skills/peal/references/*.md`)                                                                                                                                                                |
| `packages/emails` | Usually none unless user-facing notification copy or triggers described in `guides/*.mdx` changed                                                                                                                                         |
| `packages/ui`     | Only if an app UI control label or interaction described in `guides/*.mdx` changed                                                                                                                                                        |

## Scope Discipline

- **Edit existing pages first:** Do not create a new page when an existing section already owns the topic.
- **Create a new page** only for a distinct workflow, network, or integration. Register it once in `packages/site/src/lib/docs-nav.ts` and add header art in `packages/site/src/lib/docs-art.json`.
- **When moving or renaming a docs page:** Add both bare and trailing-slash redirect entries to `packages/site/public/_redirects` (enforced by `packages/site/test/docs.test.ts`).
