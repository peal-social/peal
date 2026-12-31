# Release Types and Change Detection

Use these rules to classify a Peal release from commits and PRs in `"$PREV..$NEW"`:

```bash
# Before the tag exists:
NEW=HEAD
PREV=$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$NEW")

# After the tag exists:
NEW=<new-tag>
PREV=$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$NEW^")
```

## When to Include a Highlights Section

Release type depends strictly on the total number of qualifying Highlights (breaking changes, behavior changes, feature/security highlights, and user-relevant dependency updates):

- **Minimal release (0 Highlights):** Routine bug fixes, test/CI updates, or internal refactors with no user-facing action or behavior shift (omit `## Highlights`).
- **Single Highlight (1 Highlight):** Exactly one qualifying Highlight drives the release (even if that single Highlight is a breaking change, behavior change, or security fix).
- **Multi-Highlight (2+ Highlights):** Two or more qualifying Highlights in the release.

---

## Detecting Breaking Changes

Inspect git commits and PR metadata in `"$PREV..$NEW"` for any of these signals:

1. **OpenAPI / HTTP contract break:** PR title includes `[BREAKING_CHANGE]` (required by `.github/workflows/ci.yml` when `oasdiff breaking` detects an error on `packages/sdk/fern/openapi/openapi.json`). If the PR title has `[BREAKING_CHANGE]`, it is breaking, even when it only adds a rejection.
2. **Persisted aggregate or database schema break:** Incompatible edits to persisted event/state schemas in `packages/domain/src/` or table DDL in `packages/server/src/db/` (`schema.ts`, `OperationalStoreDdl.ts`, `PlatformStoreDdl.ts`).
3. **Environment variable or compose break:** New required variable, renamed variable, or removed variable in `packages/server/src/config/ServerConfig.ts`, `docker-compose.yaml`, or `update.sh`.
4. **SDK, CLI, or MCP contract break:** Removed or renamed CLI commands or MCP tools: check `packages/domain/src/Apis.api.ts` (`pealCliExpose`, `pealMcpExpose`) and `packages/domain/src/**/*.command.ts` first, plus `packages/cli/src/`, `packages/server/src/mcp/`, and wrapper changes in `packages/sdk/fern/custom/`.
5. **Runtime requirement break:** Raised minimum Node version needed by `@peal-social/cli` or external SDKs, or a major PostgreSQL version bump in `docker-compose.yaml`. (Root `package.json` Bun bumps are internal dev/build changes and belong in Chores, not breaking changes.)

**Action:** Every breaking change gets a `## Highlights` subsection starting with `🚧 Breaking change` on its own line, migration steps in a fenced code block, and a `>` blockquote if only a subset of users or self-hosters is affected.

---

## Detecting Behavior Changes

A non-breaking PR still earns a Highlight when existing workspaces, automations, or self-hosted deployments may observe different outcomes after upgrading. If the PR title has `[BREAKING_CHANGE]`, it is breaking, even when it only adds a rejection. Inspect `fix:` and `feat:` commits touching `packages/domain/`, `packages/server/src/{adapters,auth,billing,http,mcp,workers}/`, `packages/shared/`, and `packages/app/src/features/`:

- Adds stricter validation or a new rejection where a request previously succeeded without breaking the OpenAPI contract (for example, rejecting private webhook URLs).
- Changes default scheduling, retry, rate-limit, spend-cap, or posting-option behavior.
- Changes which posts, targets, accounts, or ad Change Sheets an endpoint, webhook, or SSE stream returns.
- Changes human-approval requirements (for example, requiring review before publishing to a network via API/MCP).

**Action:** Add a Highlight with `**Behavior change**` on its own line (no emoji) and a `>` blockquote naming who is affected and what to check.

---

## Detecting Self-Hosting Upgrades

Check whether operators need extra steps whenever commits in `"$PREV..$NEW"` touch:

- `Dockerfile`, `docker-compose.yaml`, or `update.sh`
- `packages/server/src/config/ServerConfig.ts` (new, renamed, or changed env vars)
- `packages/server/src/db/` (`schema.ts`, `OperationalStoreDdl.ts`, `PlatformStoreDdl.ts`)
- `packages/server/src/backup/` (backup/restore format changes)

Check with:

```bash
git diff --stat "$PREV..$NEW" -- Dockerfile docker-compose.yaml update.sh packages/server/src/config/ServerConfig.ts packages/server/src/db/ packages/server/src/backup/
```

Touching these files means you **check**; include `## Self-Hosting Upgrade` at the top of GitHub release notes **only** when operators must take action beyond a normal `git pull && ./update.sh <X.Y.Z>` (database DDL applies automatically on boot).

---

## Detecting Dependency and Package Updates

Inspect `dependencies` diffs across shipped runtime packages (`packages/{server,app,domain,ui,emails,shared}/package.json`, shipped inside the Docker image), bundled runtime libraries in `packages/cli/package.json`, and `packages/skills/package.json`:

```bash
git diff "$PREV..$NEW" -- package.json 'packages/*/package.json'
```

Note that `packages/shared` is a private workspace package (not published to npm), `packages/skills/package.json` currently has no dependencies, and `packages/cli/package.json` has no `dependencies` field: its bundled runtime libraries (`@alchemy.run/domain`, `@effect/platform-node`, `effect`, and similar packages bundled by `bun build` into `@peal-social/cli`) live in `devDependencies`. Ignore test, type, and lint `devDependencies` (such as `@effect/vitest`, `@types/node`, and `typescript`), root `package.json` Bun bumps, and internal tooling updates (list those under `## Chores`).

- **Breaking dependency or runtime change:** Raised minimum Node version needed by `@peal-social/cli` or external SDKs, PostgreSQL major upgrade in `docker-compose.yaml`, or breaking peer/runtime change. Treat as a `🚧 Breaking change` Highlight with exact upgrade commands.
- **Non-breaking dependency or package update:** Group user-relevant runtime dependency bumps (those with a concrete user effect) or newly published packages into one `### Dependency Updates` Highlight placed last.

---

## Detecting Feature Highlights

A change qualifies as a Feature Highlight when it meets at least one criterion:

- **New social or ad network integration** or major publishing/ads capability (for example, a new adapter under `packages/server/src/adapters/` or new ad Change Sheet action).
- **Wide API, SDK, CLI, or MCP surface addition** (not a single optional query parameter).
- **New workflow across surfaces** (for example, client review batches, client connect links, SSE `/watch`, Standard Webhooks).
- **Feature leaving preview/beta or deprecation:** Always highlight even if merged under `chore:` or `fix:`.
- **Security hardening or vulnerability fix:** Always highlight (see [reference/highlights.md](highlights.md)).

**Not a Highlight** (keep in categorized bullets only):

- Single optional filter or minor field addition
- Minor layout tweak or copy polish
- Routine test, lint, oxfmt, or CI workflow chores
- Dependency updates with no user-visible impact

---

## Decision Flowchart

```text
Does the release require self-hosting operator action beyond `git pull && ./update.sh <X.Y.Z>`?
  -> Yes: Add `## Self-Hosting Upgrade` at the top (independent of Highlights)

Collect all qualifying Highlights:
  - Each breaking change (`🚧 Breaking change`)
  - Each non-breaking behavior change (`**Behavior change**`)
  - Each Feature Highlight or security fix
  - User-relevant runtime dependency updates (grouped as one `Dependency Updates` Highlight)

Count total Highlights:
  -> 0: Minimal release (omit `## Highlights`)
  -> 1: Single Highlight (even if that 1 is a breaking change)
  -> 2+: Multi-Highlight (separate with `---`, sorted by impact)
```
