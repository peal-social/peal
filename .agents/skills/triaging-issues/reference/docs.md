# Documentation Issue Triage

Covers `.github/ISSUE_TEMPLATE/docs.yml` (label `documentation`) and documentation gaps discovered during bug or support triage.

## Step 1 — Identify the Doc Type and Source of Truth

Peal's documentation has both hand-written pages and generated regions/references. Always trace a doc issue to its **source of truth** so edits are not overwritten by `bun run docs:generate` or `bun run openapi:export`:

| What the issue describes                                                                                                         | Doc type                     | Source of truth / fix location                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guide, quickstart, platform guide, agent guide, developer guide, or self-hosting page text                                       | Hand-written MDX             | `packages/site/src/content/docs/<id>.mdx` (navigation order/grouping in `packages/site/src/lib/docs-nav.ts`)                                                                                                                                                     |
| Environment variable list, plan limits, platform limit tables, MCP tool list, webhook events, or `{/* generated:... */}` regions | Generated docs region        | Underlying code definitions + `packages/utils/src/generate-docs.ts` (regenerate via `bun run docs:generate`)                                                                                                                                                     |
| Agent skill main instructions (`peal` skill overview/tools)                                                                      | Generated agent skill        | `packages/utils/src/generate-docs.ts` -> `packages/skills/skills/peal/SKILL.md` (`bun run docs:generate`)                                                                                                                                                        |
| Agent skill topic references (ads safety, analytics delta, connect/media, publishing rules)                                      | Hand-written skill reference | `packages/skills/skills/peal/references/*.md` (`ads-safety.md`, `analytics-delta.md`, `connect-and-media.md`, `publishing-rules.md`) — edited directly                                                                                                           |
| API reference endpoint description, field description, or access rule (`peal.social/docs/api-reference/<group>/<method>`)        | API reference                | Route/schema in `packages/domain/src/{Apis.api.ts,PublicRest.api.ts}` + `packages/sdk/src/export-openapi.ts` (`bun run openapi:export` -> `packages/sdk/fern/openapi/openapi.json`), or display copy in `packages/site/src/lib/{api-fields.ts,api-reference.ts}` |
| Self-hosting quickstart or Docker Compose instructions at repo root                                                              | Root self-hosting guide      | `SELF_HOST.md` (and verify against `docker-compose.yaml` + `packages/server/src/config/ServerConfig.ts`)                                                                                                                                                         |
| Repository README, security policy, or contributor guide / PR template                                                           | Repo docs                    | `README.md`, `SECURITY.md` (fixable); `.github/CONTRIBUTING.md` and any `.github/` path are blocked paths under [outcomes.md](outcomes.md) and must `escalate`                                                                                                   |

Note: Never edit `llms.txt` or `.md` doc endpoints directly — `packages/site` builds them automatically from `packages/site/src/content/docs/` and `packages/sdk/fern/openapi/openapi.json`.

## Step 2 — Verify Against the Codebase

Read both the doc file **and** the source code that implements the behavior (per `.agents/skills/peal-docs/SKILL.md`, site copy and comments are not evidence — verify in the adapter, handler, schema, or `ServerConfig.ts`):

- If the docs match the code and the reporter misread them -> **Not valid** (`close`, `close-invalid`, linking the exact section via [doc-links.md](doc-links.md)).
- If the docs disagree with the code:
  - **Code is right, docs are wrong/outdated/unclear** -> valid docs issue (Step 3).
  - **Docs describe the intended behavior, code has a bug** -> switch to [bug-report.md](bug-report.md).

## Step 3 — Decide

### Valid docs issue

- **Fits fix limits** (wrong sentence, broken link, outdated step/example, missing description in `api-fields.ts`, wrong `{/* generated:... */}` description, or small `SELF_HOST.md` clarification):
  - `outcome: "fix"`, `fix_route: "docs"`, `labels_to_add: ["documentation"]`, `comment_template: "fix-queued"`.
  - `summary`: state what is wrong and name the exact source file(s) to update (plus whether `bun run docs:generate` or `bun run openapi:export` is needed).
- **Requires escalation** (new multi-page guide, information-architecture restructure in `docs-nav.ts`, API schema change that alters the public HTTP contract, edits to blocked paths such as `.github/CONTRIBUTING.md` or any `.github/` file, changes exceeding the 10-file / 500-line limit in [outcomes.md](outcomes.md), or product decision about intended behavior):
  - `outcome: "escalate"`, `labels_to_add: ["documentation", "needs-owner"]`, `comment_template: "escalated"`, and fill `escalation` with `area: "docs"`.

### Not valid

- `outcome: "close"`, `comment_template: "close-invalid"`.
- `summary`: explain clearly what the docs say and link the exact page (see [doc-links.md](doc-links.md)).
