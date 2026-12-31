---
name: writing-releases
description: Writes GitHub release notes (`v*` tags on `peal-social/peal`) and site changelog MDX entries (`packages/site/src/content/changelog/`) in Peal's established release style. Covers minimal patch releases, single-highlight releases, multi-highlight releases, breaking changes, behavior changes, self-hosting container/env upgrades, and dependency updates. Use when preparing a release, drafting GitHub release notes from commits and PRs, or writing a changelog MDX entry.
---

# Writing Peal Releases

Generates release notes for both of Peal's release surfaces from git history and PR metadata:

1. **GitHub Release notes** for `v*` tags on `peal-social/peal` (published alongside `.github/workflows/release.yml`, which publishes `@peal-social/cli` and `@peal-social/skills` to npm, and `.github/workflows/app-images.yml`, which publishes the GHCR image). The external SDKs `@peal-social/sdk` and `peal-social` have their own versions: `.github/workflows/fern-sdks.yml` only opens regeneration pull requests in their repositories, and each SDK is published when its own repository is tagged. Never state that a `v*` release published an SDK without checking npm or PyPI. Peal uses date-based 3-part tags like `v2026.12.24` or `v2027.1.5` (with optional prerelease suffix; `release.yml` and `fern-sdks.yml` require exactly 3 numeric parts). Never zero-pad single-digit months or days in `v*` tags (use `v2027.1.5`, not `v2027.01.05`, because npm strips leading zeros and causes npm vs Docker tag drift).
2. **Site Changelog MDX** entries at `packages/site/src/content/changelog/v<year>-<month>-<day>-<slug>.mdx` (validated by `packages/site/src/content.config.ts`).

Peal derives releases directly from git history, PR metadata, and contract diffs rather than a root `CHANGELOG.md` or per-PR release fragment files. Resolve the git range with:

```bash
# Before the tag exists:
NEW=HEAD
PREV=$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$NEW")

# After the tag exists:
NEW=<new-tag>
PREV=$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$NEW^")
```

## Constraints

- **Full Changelog link is mandatory in GitHub releases:** Always the last line, bold, never a heading: `**Full Changelog**: [vPREV...vNEW](https://github.com/peal-social/peal/compare/vPREV...vNEW)`.
- **No top-level Breaking Changes section:** Embed breaking changes inside their Highlight subsection starting with `🚧 Breaking change`, never under a separate `## Breaking Changes` heading.
- **No emojis except `🚧`:** Use `🚧` only on breaking change highlights. Use no other emojis anywhere in GitHub releases or site changelogs.
- **No em-dashes and no competitor names:** Rewrite sentences with commas, colons, or periods instead of em-dashes. Never name competitors.
- **Strict bullet format in GitHub releases:** Every entry under Features, Bugs, Documentation, Chores, and Other Changes includes the conventional prefix, author link (`[@user](https://github.com/user)` or `[@bot](https://github.com/apps/bot)`), and PR link (`[#NNNN](https://github.com/peal-social/peal/pull/NNNN)`).
- **Bare PR links in Highlights:** Place one bare markdown PR link per line at the bottom of each Highlight subsection, with no surrounding prose.
- **Sort Highlights by impact:** `🚧 Breaking change` -> `**Behavior change**` -> Feature highlights -> `Dependency Updates` last.
- **Include self-hosting upgrade steps only when operators must take extra action:** Touching `Dockerfile`, `docker-compose.yaml`, `update.sh`, `packages/server/src/config/ServerConfig.ts`, `packages/server/src/db/`, or `packages/server/src/backup/` means you **check**; add `## Self-Hosting Upgrade` at the top of GitHub release notes only when operators must take action beyond a normal `git pull && ./update.sh <X.Y.Z>` (DDL applies automatically on boot). Follow the exact upgrade order: (1) back up PostgreSQL, (2) add any new env vars to `.env`, (3) run `git pull && ./update.sh <X.Y.Z>` (**without** the leading `v`, because `app-images.yml` strips `v` and `update.sh` passes `$1` verbatim to Docker).
- **Include fenced code blocks for every required action:** If an operator or developer must run a command, set an env var, or update SDK/CLI usage, show the exact snippet.

## Load Reference Files When Needed

> **Load at least one reference file before writing.**

| Task                                                                                                                  | Load                                                     |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| GitHub release section order, bullet syntax, and Site Changelog MDX frontmatter/structure                             | [reference/format.md](reference/format.md)               |
| Deciding release type and detecting breaking changes, behavior changes, self-host/DB upgrades, and dependency updates | [reference/release-types.md](reference/release-types.md) |
| Ordering and writing Highlight subsections, security fixes, and docs links                                            | [reference/highlights.md](reference/highlights.md)       |

## Quick Reference

### Release Type Decision

| Commit set                                                                                                                                  | Release type                         |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Only routine fixes or chores, no user-facing impact                                                                                         | Minimal (no `## Highlights` section) |
| One notable fix or capability drives the release                                                                                            | Single Highlight                     |
| Multiple notable capabilities, behavior changes, or breaking changes                                                                        | Multi-Highlight                      |
| Any PR with `[BREAKING_CHANGE]` title, breaking `oasdiff`, breaking DB/aggregate change, required env var, or breaking SDK/CLI/MCP contract | `🚧 Breaking change` Highlight       |
| Non-breaking fix/feature that alters existing publishing, ads, auth, or API behavior                                                        | `**Behavior change**` Highlight      |
| Self-hosted operator action needed beyond a normal `git pull && ./update.sh <X.Y.Z>`                                                        | `## Self-Hosting Upgrade` at the top |
| User-relevant runtime dependency updates                                                                                                    | Last Highlight: `Dependency Updates` |

### GitHub Release Section Order (omit empty sections)

```text
Release notice paragraph (only if superseding a prior tag)
## Self-Hosting Upgrade
## Highlights
## Features
## Bugs
## Documentation
## Chores
## Other Changes
## New Contributors
**Full Changelog**: [vPREV...vNEW](https://github.com/peal-social/peal/compare/vPREV...vNEW)
```

### Publishing GitHub Release Notes

When a `v*` tag is pushed, `.github/workflows/release.yml`'s `github-release` job creates the GitHub Release with `--generate-notes`. Once that job finishes and the maintainer approves your drafted notes, publish them with:

```bash
gh release edit <tag> --repo peal-social/peal --notes-file <file>
```

> **CRITICAL:** Never run `gh release create` before the tag exists. Creating a release on a new tag creates the tag itself and immediately triggers publishing workflows.

### Site Changelog Verification

Whenever you add or edit `packages/site/src/content/changelog/v*.mdx`, verify with:

```bash
bun run --cwd packages/site build && bun run --cwd packages/site test && bun run site:check
```

## Common Mistakes

- [ ] Adding a top-level `# v2026.12.25` title to GitHub release notes (GitHub renders the release title separately)
- [ ] Passing a leading `v` to `./update.sh` (`./update.sh v2026.12.25` breaks Docker tag lookup; always pass `./update.sh 2026.12.25` without `v`)
- [ ] Running `gh release create` before a `v*` tag exists instead of waiting for `release.yml` and running `gh release edit`
- [ ] Creating a separate `## Breaking Changes` section instead of embedding `🚧 Breaking change` inside its Highlight
- [ ] Putting Highlights out of impact order (feature before a breaking or behavior change)
- [ ] Using em-dashes, emojis other than `🚧`, or competitor names
- [ ] Putting `---` after the last Highlight right before `## Features`
- [ ] Linking bot authors to `https://github.com/<bot>` instead of `https://github.com/apps/<bot>`
- [ ] Wrapping Highlight PR links in prose (`See [#123](https://github.com/peal-social/peal/pull/123)`) instead of bare links, one per line
- [ ] Missing `## Self-Hosting Upgrade` when a required env var or schema/container upgrade step is needed
- [ ] Using multiline template literals inside `<CodeTabs tabs={[...]}>` in a site changelog MDX file (use `["..."].join("\n")` arrays so `bun run fmt` preserves indentation)
- [ ] Setting an invalid `visual` or `surfaces` value in site changelog frontmatter

> Adapted from [medusajs/medusa](https://github.com/medusajs/medusa) under the MIT License (see [LICENSE](LICENSE)).
