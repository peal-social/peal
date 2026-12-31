# Outcome Criteria

How to choose between `fix`, `escalate`, `rewrite`, and `slop`. Other outcomes are defined in the category reference files.

## Fix Limits

Pick `fix` only when the expected change satisfies **all** of these:

- At most **10 files** and **500 changed lines** (added + removed), excluding tests and generated contract/docs artifacts (`packages/sdk/fern/openapi/openapi.json`, generated regions updated by `bun run docs:generate`).
- **No database/DDL migrations** and no edits to `packages/server/src/db/{schema,OperationalStoreDdl,PlatformStoreDdl}.ts`.
- **No breaking persisted aggregate state changes:** Any new field on persisted `@alchemy.run/domain` aggregate state must use `Schema.optionalKey(...)`.
- **No breaking public API, SDK, CLI, or event changes:** No removed or renamed HTTP routes, request/response fields, webhook/domain event shapes, MCP tool names, or environment variables.
- **No blocked paths:** Does not touch `package.json`, `bun.lock`, `.github/` (except adding a row at the top of `.github/test-failure-log.md`), `.agents/`, `.claude/`, `packages/stacks/`, `Dockerfile`, `docker-compose.yaml`, `.env*`, `.varlock/`, `.mcp.json`, or any binary file.
- **Confirmed root cause:** You located the defective code or docs lines on the current branch, and the intended behavior is unambiguous from docs, types, traits, or surrounding code.

`fix_route`:

- `"bug"`: code change under `packages/` (including accessibility barriers) requiring a regression test.
- `"docs"`: documentation change in `packages/site/src/content/docs/`, `SELF_HOST.md`, `README.md`, `SECURITY.md`, `packages/skills/skills/peal/references/`, `packages/utils/src/generate-docs.ts`, `packages/domain/src`, `packages/sdk/src/export-openapi.ts`, or `packages/site/src/lib/{api-fields.ts,api-reference.ts}`. See [docs.md](docs.md).

## Escalate (Maintainer Handoff)

Pick `escalate` and populate the `escalation` object (under 200 words total across the five prose sections) when the issue is real or credible and any of these apply:

- **Security or privacy (`area: "security"`):** Any vulnerability, credential exposure, cross-workspace access, SSRF, XSS, SQLi, personal data breach, or public sensitive-data exposure requiring maintainer redaction — escalate immediately and privately per `SECURITY.md` regardless of fix size. (Routine personal data access, export, or deletion requests with no exposed sensitive data close privately to `privacy@peal.social`; see [other-categories.md](other-categories.md#personal-data--gdpr-requests).)
- **Data loss or production incident:** Active outage on `peal.social` / `app.peal.social` / `api.peal.social`, corrupted workspace data, or duplicate-publish/billing-charge risk.
- **Money, billing, or ads spend ceilings:** Stripe billing/settlement logic, withdrawal/cancellation compliance, or paid ads (Meta, Google, TikTok, and gated X Ads) spend-ceiling and Change Sheet approval invariants (`packages/domain/prove/`, `packages/server/tla/`).
- **Database or persisted state schema:** Needs Drizzle/DDL migrations or a non-additive change to persisted `@alchemy.run/domain` state.
- **Public contract change:** Alters HTTP routes, OpenAPI/Fern SDK contracts (`packages/sdk/fern/openapi/openapi.json`), webhook/event payloads, MCP tool schemas, or `ServerConfig` / `docker-compose.yaml` environment variables.
- **Cross-package or architectural:** Changes interactions across multiple core packages (`domain`, `server`, `app`, `stacks`) or needs a concurrency/locking/auth/caching design decision.
- **Peal Cloud operations (`area: "cloud"`):** Hosted account, Stripe billing, OAuth app quota, or deployment behavior not covered by docs.
- **Unclear root cause or multiple valid designs:** Exceeds fix limits, cannot be confirmed from code alone, or requires a product/maintainer choice.

## AI-Assisted Issues vs Fabricated Slop

Per `.github/CONTRIBUTING.md`, **AI-assisted contributions and bug reports are welcome in Peal when accurate and verified**. Never penalize an issue simply because it uses headings, bullet points, polished prose, non-native English, or an AI tool attribution.

Judge substance first, verifying every technical claim against the repository (`Read`, `Grep`, `packages/`, `packages/site/src/content/docs/`):

**Verified fabrication signals** (must be confirmed directly against the repo):

- References files, packages, classes, functions, MCP tools, CLI commands, HTTP endpoints, or environment variables that do not exist in `peal-social/peal`.
- Pastes code snippets, diffs, or stack traces that contradict the codebase (invented signatures, wrong packages, impossible paths/line numbers).
- Claims reproduction results for commands or flags that do not exist in Peal (e.g. wrong package manager or invented config files).

**Empty-filler style signals** (only relevant when paired with missing specifics or fabrications):

- Long generic preambles and boilerplate headings ("Executive Summary", "Strategic Impact", "Proposed Architecture") with **zero concrete specifics** (no version/commit, no steps to reproduce, no actual error/log/`requestId`).
- Repetitive buzzwords explaining basic concepts instead of describing what happened.

| Findings                                                                                   | Outcome                          | Guidance                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accurate, specific report (whether human-written or AI-assisted)                           | Normal flow                      | Proceed to Step 1 (duplicates) and Step 2 (categorize)                                                                                                                                   |
| At least one **verified fabrication** paired with generic generated filler                 | `slop` (`close-ai-slop`)         | Name the specific verified mismatches neutrally (e.g. "referenced `packages/server/src/FooService.ts` and `PEAL_FAKE_FLAG` do not exist in this repository") without accusing the author |
| Pure generic generated filler with **no actionable specifics** and no verified fabrication | `rewrite` (`needs-rewrite`)      | Ask neutrally for concrete details (environment, commit/version, shortest repro steps, actual error output)                                                                              |
| Honest mistake / wrong file guess in an otherwise concrete human report                    | Normal flow (often `needs-info`) | Never mark honest misidentifications as `slop`                                                                                                                                           |

### Re-triage of an issue labeled `requires-rewrite`

When the author edits or replies to an issue labeled `requires-rewrite`, inspect the **latest** title, body, and reply:

- Still lacks concrete specifics (pure generic filler): pick `rewrite` again.
- Now provides concrete details: accept the rewrite, run the normal flow (Step 1 onward), and include `"requires-rewrite"` in `labels_to_remove` (similarly, when re-triaging an issue labeled `requires-more` into another outcome, include `"requires-more"` in `labels_to_remove`).
- Never pick `none` on an issue labeled `requires-rewrite` — decide `rewrite` or a substantive outcome.
