# Prose Rules and Automated Checks

Peal enforces documentation quality through automated tests and scripts rather than external prose linters. Follow these prose standards and run the full check pipeline before pushing.

## Prose Standards

- **Second person, active voice:** Address the reader as "you" or use direct imperatives ("Select **Create API key**", "Call `posts.validate` before you schedule"). Avoid "we", "our", "let's" in instructional docs.
- **Say what to do, then what happens:** "Select **Next queue slot**. Peal picks the first open slot in the next eight weeks."
- **Short sentences:** Aim for concise sentences (~20-25 words). Split multi-clause explanations into separate sentences or a short bullet list.
- **Exact UI wording:** Match labels, tab names, and error messages verbatim from `packages/app` and `packages/server`. Bold clickable UI labels (`**Settings > Webhooks**`).
- **No filler or sales words:** Cut "simply", "just", "easily", "seamlessly", "powerful", "effortlessly", "obviously", "basically".
- **No em-dashes in changelogs and minimal in docs:** Prefer commas, colons, or two short sentences.
- **No Latin abbreviations:** Write "for example" instead of "e.g.", and "that is" instead of "i.e.".
- **No bare URLs in prose:** Wrap external links as `[label](https://...)` and internal links as `[label](/docs/...)`.
- **No competitor names:** Never mention competitors anywhere in docs, examples, comparisons, or blog posts.
- **Synthetic Northstar data only:** Use `ws_northstar`, `post_winter_blend`, `post_winter_menu`, `conn_li_northstar`, `conn_x_northstar`, `conn_tt_northstar`, `peal_sk_...`, and `https://example.com/...` in examples.
- **Humanize new prose:** Run the `humanizer` skill on newly written paragraphs when available to strip AI-sounding cadence and filler.

---

## Automated Checks and What Each Enforces

### 1. Generated docs and drift (`bun run docs:check && bun run docs:impact`)

- `bun run docs:check` (`packages/utils/src/generate-docs.ts --check`): verifies every `{/* generated:... */}` region, `environment-variables.mdx`, and `packages/skills/skills/peal/SKILL.md` matches the source code.
- `bun run docs:impact` (`packages/utils/src/drift-checklist.ts --enforce`): checks every changed file against `sources:` frontmatter globs and `DRIFT_RULES` in `packages/utils/src/drift-scope.ts` (for non-doc files such as `marketing-data.ts`, `pricing.astro`, `SELF_HOST.md`, and `privacy-policy.astro`) and fails until each affected file is updated or acknowledged with `Docs-Reviewed: <page-or-repo-path>: <reason>`.

### 2. Site link checker (`packages/site/scripts/check-site-links.ts`)

Verifies every internal link and `#anchor` across built pages resolves to a real route and heading.

### 3. Code snippet validator (`packages/site/scripts/check-docs-snippets.ts`)

Scans every fenced `ts`/`typescript` and `py`/`python` block in `packages/site/src/content/{docs,blog,changelog}/**/*.mdx` (unless marked `no-check` or `pseudo`):

- **TypeScript:** Must transpile cleanly with `Bun.Transpiler`; `new AbortController()` and `new PealClient(...)` must be declared before use; `PealClient` options and request options must use camelCase (`token`, `baseUrl`, `maxRetries`, `timeoutInSeconds`, `abortSignal`; never snake_case like `api_key` or `base_url`).
- **Python:** Must pass `python3 -m py_compile`; no mixed tabs/spaces; indented block after every block header; Peal SDK dict keys and methods must use snake_case (never TypeScript camelCase like `proposeChange` or `workspaceId`).

### 4. MDX hygiene (`packages/site/scripts/check-mdx-hygiene.ts`)

Scans every `.mdx` file under `packages/site/src/content/`:

- **No raw lowercase `<placeholder>` tags** in prose outside code fences and inline backticks (wrap placeholders like `` `<workspace-id>` `` in backticks).
- **Valid blog authors:** Every blog post must have non-empty `authors` whose IDs exist in `packages/site/src/content/authors.json`.
- **Valid `visual`:** When set, must be in `{publishing, ads, mcp, media, self-host, agency}`.
- **No unfinished placeholders:** `TBD`, `TODO`, and `FIXME` fail in any non-draft MDX file (`draft !== true`).

### 5. Docs unit tests (`bun run --cwd packages/site test`)

`packages/site/test/docs.test.ts` enforces:

- Every page in `packages/site/src/content/docs/` appears in `packages/site/src/lib/docs-nav.ts` **exactly once**.
- Every page has `title`, a period-terminated `description`, and **no `# H1`** in the body.
- Every moved-page entry in `packages/site/public/_redirects` redirects both with and without a trailing slash to an existing docs page.
- Every `curl https://api.peal.social/v1/...` example calls a real endpoint from `packages/sdk/fern/openapi/openapi.json` with valid JSON and real request fields (no unknown keys, no missing required keys).
- Every `peal.<group>.<method>(` (TS) and `client.<group>.<method>(` (Python) call matches an OpenAPI operation callable with an API key (never a browser-session-only endpoint).

### 6. Running the full verification loop

Run the verification commands in [SKILL.md](../SKILL.md#verification-loop) and review the Common Mistakes checklist there before pushing.
