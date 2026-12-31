# Release Notes and Site Changelog Format

Covers both release surfaces: GitHub Release notes on `peal-social/peal` and Site Changelog MDX entries in `packages/site/src/content/changelog/`.

---

## Surface 1: GitHub Release Notes

### Section Order

Do not add a `# Heading` title at the top of the release body. Start with a release notice (only if superseding a prior tag), then `## Self-Hosting Upgrade` (only when applicable), then `## Highlights`, then categorized bullets, and always end with `**Full Changelog**`:

```markdown
## Self-Hosting Upgrade

(only if self-hosted containers, DB schema, or required env vars changed)

## Highlights

(only if there are qualifying highlights; see reference/release-types.md)

## Features

## Bugs

## Documentation

## Chores

## Other Changes

## New Contributors

**Full Changelog**: [vPREV...vNEW](https://github.com/peal-social/peal/compare/vPREV...vNEW)
```

Omit any empty section. Keep `**Full Changelog**` always last, bold, and never as a heading.

### Release Notices

When a release supersedes a broken tag, open with a single plain paragraph before the first heading stating which tag it replaces, why, and linking to the earlier tag's notes if they contain upgrade or security steps still needed:

```markdown
This release supersedes v2026.12.24, which failed to publish the `@peal-social/cli` npm package. Refer to the [v2026.12.24 notes](https://github.com/peal-social/peal/releases/tag/v2026.12.24) for the security and self-hosting details carried forward here.
```

### Self-Hosting Upgrade Section

Touching `Dockerfile`, `docker-compose.yaml`, `update.sh`, `packages/server/src/config/ServerConfig.ts`, `packages/server/src/db/`, or `packages/server/src/backup/` means you must check whether operators have extra steps. Include `## Self-Hosting Upgrade` at the top **only** when operators must take action beyond a normal `git pull && ./update.sh <X.Y.Z>` (database DDL applies automatically on boot).

Always present the upgrade steps in this order: (1) back up PostgreSQL, (2) add any new environment variables to `.env`, (3) run `git pull && ./update.sh <X.Y.Z>` **without** the leading `v` (`app-images.yml` strips `v` from image tags and `update.sh` passes `$1` verbatim to Docker). `./update.sh` inspects the OCI digest, verifies SLSA provenance with Cosign against `.github/workflows/app-images.yml`, pins the digest in `.env`, and restarts the 2-container stack:

````markdown
## Self-Hosting Upgrade

1. Back up PostgreSQL before upgrading (database DDL applies automatically on boot).
2. Add these new environment variables to `.env`:

```dotenv
PEAL_NEW_REQUIRED_VAR=...
```

3. Pull the updated compose files, verify the container image, and restart your stack (pass the version without a leading `v`):

```bash
git pull && ./update.sh 2026.12.25
```

See the [self-hosting operate guide](https://peal.social/docs/self-hosting/operate) and [environment variables reference](https://peal.social/docs/environment-variables) for details.
````

If no new environment variables are required, omit step 2 and list only the backup and `git pull && ./update.sh <X.Y.Z>` (plus any required compose or restore action).

### Bullet Format

Every entry in Features, Bugs, Documentation, Chores, and Other Changes uses this exact format:

```markdown
- <type>(<scope>): <description> by [@username](https://github.com/username) in [#NNNN](https://github.com/peal-social/peal/pull/NNNN)
```

- Start each entry with `- ` (hyphen, one space).
- Human authors: `[@username](https://github.com/username)`.
- Bot authors: drop any `app/` prefix and link to `https://github.com/apps/<bot>` (for example, `[@dependabot](https://github.com/apps/dependabot)` or `[@renovate](https://github.com/apps/renovate)`).
- PR link: `[#NNNN](https://github.com/peal-social/peal/pull/NNNN)`.
- Keep the conventional commit prefix from the PR title (`feat(publishing):`, `fix(ads):`, `docs(site):`, `chore(deps):`).

### Commit Prefix to Section Mapping

| Conventional commit prefix                               | Section       |
| -------------------------------------------------------- | ------------- |
| `feat:` / `feat(scope):`                                 | Features      |
| `fix:` / `fix(scope):`                                   | Bugs          |
| `docs:` / `docs(scope):`                                 | Documentation |
| `chore:`, `refactor:`, `perf:`, `build:`, `ci:`, `test:` | Chores        |
| `fix(ci):`, `Revert "..."`                               | Chores        |
| Anything else that does not fit cleanly                  | Other Changes |

### New Contributors Section

Include when first-time contributors appear in the release:

```markdown
## New Contributors

- [@username](https://github.com/username) made their first contribution in [#NNNN](https://github.com/peal-social/peal/pull/NNNN)
```

### Full Changelog Line

Always the final line of the GitHub release body (resolve `PREV` and `NEW` using the `PREV`/`NEW` block in `SKILL.md`: pass `<new-tag>^` once tagged, or `HEAD` before tagging):

```markdown
**Full Changelog**: [v2026.12.24...v2026.12.25](https://github.com/peal-social/peal/compare/v2026.12.24...v2026.12.25)
```

---

## Surface 2: Site Changelog MDX (`packages/site/src/content/changelog/`)

Create a site changelog entry for every user-facing minor or major release (and notable patch releases). Name the file `packages/site/src/content/changelog/v<year>-<month>-<day>-<short-slug>.mdx` (for example, `v2026-12-25-tiktok-analytics-and-live-watch.mdx`).

### Required and Optional Frontmatter (`packages/site/src/content.config.ts`)

```yaml
---
title: "Short outcome-focused release title"
summary: "One-sentence summary of the release for feeds and cards."
publishedAt: 2026-12-25
version: "v2026.12.25"
releaseType: "minor" # "major" | "minor" | "patch"
lifecycle: "ga" # optional: "ga" | "preview" | "breaking"
categories:
  - "new" # one or more of: "new" | "improved" | "fixed" | "breaking"
surfaces:
  - "app" # one or more of: "app" | "api" | "sdk" | "cli" | "mcp" | "self-host"
featured: false # optional boolean
visual: "publishing" # optional: "publishing" | "ads" | "mcp" | "media" | "self-host" | "agency"
tryItHref: "https://app.peal.social" # optional
docsHref: "/docs/guides/write-and-schedule" # optional
minorGroups: # optional grouped bullet list rendered below the story
  - label: "Publishing"
    items:
      - "Short concrete improvement in plain language."
  - label: "Developers and self-hosting"
    items:
      - "Another concise improvement."
---
```

### Site Changelog Body Rules

- Do not add `# H1` in the body (the changelog layout renders `title`). Use `###` headings for feature sections.
- Import Astro primitives explicitly if used:
  ```mdx
  import Callout from "../../components/primitives/callout.astro";
  import CodeTabs from "../../components/primitives/code-tabs.astro";
  ```
- Inside `<CodeTabs tabs={[...]}>`, always write multi-line `code` values as `["line 1", "    line 2"].join("\n")` arrays so `bun run fmt` preserves indentation.
- Link internally with root-relative paths (`/docs/guides/ads`, `/docs/self-hosting`, `/pricing`).
- Use synthetic Northstar workspace data (`ws_northstar`, `post_winter_blend`, `conn_li_northstar`).
- Zero em-dashes, zero emojis (except `🚧` if documenting a breaking change), zero competitor names.
- Validate with `bun run --cwd packages/site build && bun run --cwd packages/site test && bun run site:check`.
