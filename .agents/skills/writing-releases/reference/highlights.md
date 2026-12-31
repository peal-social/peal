# Writing the Highlights Section

## Structure

Each Highlight is an `###` subsection. Separate multiple Highlights with `---`. Never place `---` after the last Highlight (let `## Features` or the next `##` heading follow the last PR link directly). Use `####` only for sub-parts of one Highlight.

```markdown
## Highlights

### Descriptive Outcome Title

Short explanation of what changed and why it matters.

[#412](https://github.com/peal-social/peal/pull/412)

---

### Another Highlight Title

Short explanation of the second highlight.

[#418](https://github.com/peal-social/peal/pull/418)
```

---

## Ordering

Always sort Highlights from highest to lowest upgrade impact:

1. `🚧 Breaking change` subsections (including breaking OpenAPI, DB, env var, CLI/SDK, or runtime changes)
2. `**Behavior change**` subsections (non-breaking changes that alter existing behavior)
3. Feature highlights and security fixes
4. Low-impact updates, ending with `### Dependency Updates` when present

---

## H3 Heading

- Use title case and summarize the user-facing outcome, never the verbatim PR title.
- Good: `Live Post Status over Server-Sent Events`
- Good: `Require Human Review for API YouTube Uploads`
- Bad: `feat(http): add /v1/WorkspacePosts/{key}/watch sse handler`
- Bad: `Publishing Updates`

---

## Body Prose Rules

- Write 1 to 4 concise sentences in active voice stating what changed, why it matters, and what action is required.
- Avoid "we" when describing product changes ("Peal now verifies...", not "We added..."). "We recommend" is fine for security upgrade calls to action.
- Explicitly note when a change applies only to Peal Cloud or only to self-hosted deployments.
- Never use em-dashes, never use emojis except `🚧`, and never name competitors.

### Breaking Change Example

````markdown
### Rename `POST /v1/Schedule` to `POST /v1/SchedulePost`

🚧 Breaking change

> Only affects direct HTTP callers. Users of `@peal-social/sdk` and `peal-social` get the updated path once they install an SDK version that includes it.

The schedule endpoint path is now `/v1/SchedulePost` to match the rest of the v1 command routes. Update direct HTTP requests and update the SDKs once their new versions are published:

```bash
npm install @peal-social/sdk@alpha
pip install --upgrade peal-social
```

[#412](https://github.com/peal-social/peal/pull/412)
````

Check the current tag with `npm view @peal-social/sdk dist-tags` before you write the install command.

### Behavior Change Example

```markdown
### Shorter Response Timeout for Webhook Deliveries

**Behavior change**

> Affects workspaces with webhook endpoints that regularly take longer than 15 seconds to respond.

Webhook delivery attempts now time out after 15 seconds instead of 30 seconds before scheduling the next backoff retry. Ensure your webhook receiver acknowledges events quickly and processes heavy work asynchronously.

Learn more in the [webhooks guide](https://peal.social/docs/developers/webhooks).

[#425](https://github.com/peal-social/peal/pull/425)
```

### Feature Highlight Example

```markdown
### Client Connect Links for Agency Onboarding

Workspace owners can now generate a time-limited Client Connect Link so a client can link their social accounts without creating a Peal login. By default, a link lasts 7 days and allows 5 connections, scoped to the chosen workspace.

Learn more in the [Client Connect Links guide](https://peal.social/docs/guides/client-connect-links).

[#430](https://github.com/peal-social/peal/pull/430)
```

### Non-Breaking Dependency Updates Example

```markdown
### Dependency Updates

- Updated `better-auth` to `1.x.y`, fixing Safari cookie expiry during OAuth sign-in on self-hosted instances.
- Updated `lucide` to `1.x.y`, adding refreshed social and status icons across the app and docs.

[#439](https://github.com/peal-social/peal/pull/439)
```

---

## Documentation Links

When a Highlight introduces or changes a documented feature, end the prose with a "Learn more" sentence linking to the live page on `https://peal.social/docs/...` (in GitHub releases) or `/docs/...` (in site changelogs):

- Verify the target file exists under `packages/site/src/content/docs/` and is listed in `packages/site/src/lib/docs-nav.ts`.
- Link to the regular page URL, never the `.md` URL.

---

## Security Fix Highlights

Structure security fixes in three parts:

1. State what was hardened and which surfaces or configurations were affected (for example, webhook registration validation or OAuth callback state verification).
2. State clearly whether Peal Cloud is already patched ("Peal Cloud is already updated and requires no action.") and tell self-hosted operators to upgrade immediately via `git pull && ./update.sh <X.Y.Z>` (passing the version without a leading `v`, after backing up PostgreSQL and updating `.env` if needed).
3. Never invent advisory URLs or CVE numbers that have not been assigned; link only to published advisories or leave a placeholder comment for maintainers before publishing.

---

## Code Blocks and PR Links

- Place any required command, `.env`, or SDK snippet after the prose and before the PR links.
- Place PR links at the bottom of the Highlight subsection as bare links, one per line:

```markdown
[#412](https://github.com/peal-social/peal/pull/412)
[#418](https://github.com/peal-social/peal/pull/418)
```

Never wrap PR links in prose such as `See [#412](https://github.com/peal-social/peal/pull/412)`.
