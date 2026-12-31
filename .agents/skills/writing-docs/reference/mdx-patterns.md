# Astro 7 MDX Patterns

Exact frontmatter, component, code-tab, link, and generated-region syntax used in `packages/site/src/content/`.

## Frontmatter Schemas (`packages/site/src/content.config.ts`)

### Docs (`packages/site/src/content/docs/**/*.mdx`)

```yaml
---
title: Publish posts
seoTitle: "Optional longer SEO title"
description: One-sentence summary that ends with a period.
sources:
  - packages/domain/src/publishing/Post.aggregate.ts
  - "packages/app/src/features/publish/*.ts"
faq:
  - question: Optional FAQ question?
    answer: Concise answer shown in the rendered FAQ section.
---
```

Enforcement and registration rules:

- `packages/site/test/docs.test.ts` enforces `title`, an unquoted, single-line `description` ending in a period, no `# H1` in the body (the layout renders `title` as `<h1>`), and **exactly one** entry per docs file in `packages/site/src/lib/docs-nav.ts`.
- `packages/site/scripts/check-mdx-hygiene.ts` (part of `bun run site:check`) rejects invalid YAML frontmatter, including an unquoted `description` that contains `: `.
- `packages/site/src/content.config.ts` and `packages/utils/src/drift-scope.ts` enforce `sources` (array of repo-root globs; use `[]` only when no source file governs the page).
- Add a matching page-ID entry in `packages/site/src/lib/docs-art.json`; missing header art fails silently and must be checked visually.

### Blog (`packages/site/src/content/blog/*.mdx`)

```yaml
---
title: "Post title"
description: "One-sentence summary."
publishedAt: 2026-12-15
authors:
  - "peal-team"
category: "engineering"
tags:
  - "self-hosting"
visual: "self-host"
draft: false
---
```

- Every entry in `authors` must exist in `packages/site/src/content/authors.json`.
- `category` is a lowercase slug: `ads-control`, `ai-mcp`, `engineering`, `guides`, `releases`, or `self-hosting`.
- `visual` (optional) must be one of: `publishing`, `ads`, `mcp`, `media`, `self-host`, `agency`.

### Changelog (`packages/site/src/content/changelog/*.mdx`)

See `.agents/skills/writing-releases/SKILL.md` for full changelog frontmatter rules (`version`, `releaseType`, `surfaces`, `categories`, `lifecycle`, `minorGroups`, `visual`, `tryItHref`, `docsHref`).

---

## Injected Docs Components

`packages/site/src/pages/docs/[...slug].astro` automatically injects these components into every docs MDX page (no `import` needed inside `packages/site/src/content/docs/`):

| Component            | Purpose                                     | Key props                                                                                                           |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `<Callout>`          | Highlighted note/warning/agent boundary     | `tone="note" \| "tip" \| "ai" \| "warning" \| "danger"`, optional `title`, `icon` (`PealIconName`)                  |
| `<Cards>` + `<Card>` | Linked next-step cards                      | `<Card title="..." href="/docs/..." icon="zap">Short summary.</Card>`                                               |
| `<CodeGroup>`        | Auto-tabbed fenced blocks (`syncKey="sdk"`) | Wraps consecutive fenced `ts`, `python`, `bash` (cURL or `peal ...` CLI), `json` blocks                             |
| `<Screenshot>`       | Theme-aware light/dark app screenshot       | `name="composer"` (loads `/docs/screenshots/<name>-{light,dark}.webp`), `height={800}` (at width 1280), `alt="..."` |
| `<StepList>`         | Auto-numbered `###` headings                | Wraps plain Markdown `###` headings so anchors, TOC, and `.md` output stay clean                                    |

Note: In `packages/site/src/content/blog/` and `packages/site/src/content/changelog/`, import `Callout` or `CodeTabs` explicitly from `../../components/primitives/...`.

### Callout Examples

```mdx
<Callout tone="note">
  A slot doesn't publish anything on its own. Drafts stay drafts until someone
  schedules them.
</Callout>

<Callout tone="ai" title="Some things always need a person">
  Agents can't approve ad changes, raise spending limits, connect accounts, or
  change your plan.
</Callout>
```

### StepList Example

Keep `###` headings inside `<StepList>` as plain Markdown (do not prefix with "Step 1:"):

```mdx
<StepList>

### Create an API key

Open **Settings > API Keys** and select **Create API key**.

### Install an SDK

Run `npm install @peal-social/sdk@alpha`.

</StepList>
```

### Screenshot Example

Capture light and dark `.webp` screenshots from `/demo` at 1280px width into `packages/site/public/docs/screenshots/<name>-light.webp` and `<name>-dark.webp`:

```mdx
<Screenshot
  name="composer"
  height={800}
  alt="The composer with an X override, a first comment, and a live preview beside them"
/>
```

### Cards Example

```mdx
<Cards>
  <Card
    title="Publish to several networks"
    href="/docs/developers/publish-posts"
    icon="calendar"
  >
    Overrides, checks, and retries.
  </Card>
  <Card title="Handle errors" href="/docs/developers/errors" icon="circleAlert">
    What each code means and what to do.
  </Card>
</Cards>
```

---

## `<CodeGroup>` vs `<CodeTabs>`

### Prefer `<CodeGroup>` in docs pages

Inside `packages/site/src/content/docs/`, wrap consecutive fenced code blocks in `<CodeGroup>`. It automatically creates synced tabs (`TypeScript`, `Python`, `cURL`, `CLI` when a `bash` block starts with `peal `, `JSON`), keeps snippets testable by `check-docs-snippets.ts` and `docs.test.ts`, and unwraps cleanly for `.md` agent output:

````mdx
<CodeGroup>

```ts
const view = await peal.posts.get("ws_northstar");
```

```python
view = client.posts.get("ws_northstar")
```

```bash
curl "https://api.peal.social/v1/WorkspacePosts/ws_northstar" \
  -H "Authorization: Bearer $PEAL_API_KEY"
```

</CodeGroup>
````

### Using `<CodeTabs>` directly (filenames, badges, custom labels)

When you need custom tab labels, filenames, icons, or non-standard sync keys (`syncKey`: `"pkg" | "sdk" | "interface" | "client"`), import `CodeTabs` from `../../components/primitives/code-tabs.astro` (adjust relative depth as needed). With `syncKey="sdk"`, use tab IDs `"ts"`, `"py"`, `"curl"`, `"cli"`, and `"json"` so they stay synced with `<CodeGroup>`.

> **CRITICAL (`oxfmt` indentation rule):** Never use multiline backtick template literals inside `<CodeTabs tabs={[...]}>` JSX props. `bun run fmt` (`oxfmt`) strips indentation inside multiline JSX template literals, breaking Python and JSON snippets. Always build multi-line code strings with `["line 1", "    line 2"].join("\n")`:

```mdx
<CodeTabs
  ariaLabel="Peal client setup"
  syncKey="sdk"
  tabs={[
    {
      code: [
        "from peal_social import Peal",
        "",
        "client = Peal()",
        'view = client.posts.get("ws_northstar")',
        "if view:",
        "    print(len(view.posts))",
      ].join("\n"),
      filename: "list_posts.py",
      id: "py",
      label: "Python",
      lang: "python",
    },
  ]}
/>
```

---

## Generated Regions

Never edit text between generated markers:

```mdx
{/* generated:webhook-events */}
...
{/* end generated:webhook-events */}
```

Run `bun run docs:generate` (`packages/utils/src/generate-docs.ts`) to update all generated regions, `environment-variables.mdx`, and `packages/skills/skills/peal/SKILL.md`.

---

## Internal Links and Tables

- **Internal site links** always use absolute site paths starting with `/` (for example, `/docs/guides/ads`, `/docs/developers/authentication#scopes`, `/docs/api-reference/posts/create`, `/pricing`, `/changelog`). Never link to `.mdx` filenames or `.md` URLs directly (`packages/site/scripts/check-site-links.ts` validates every link and anchor).
- **Tables** use standard GFM Markdown pipe tables (`| Column | ... |`). `packages/site/src/lib/rehype-table-wrap.ts` wraps them for responsive horizontal scrolling automatically.
- **Pseudocode fences:** Add `no-check` or `pseudo` to the fence info string (for example, ` ```ts no-check `) only for deliberately incomplete pseudocode that is not meant to compile. Keep real API/SDK examples checked.
