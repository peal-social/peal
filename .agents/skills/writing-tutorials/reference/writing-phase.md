# Phase 2: Write and Validate the Tutorial MDX

Follow these steps after Phase 1 is complete and the user confirms you may proceed to writing.

> **Prerequisites:** Also load `.agents/skills/writing-docs/SKILL.md`, `.agents/skills/peal-docs/SKILL.md`, [reference/tutorial-conventions.md](tutorial-conventions.md), and [reference/concept-definitions.md](concept-definitions.md).

## Step 1: Map Steps in Dependency Order

Outline the tutorial steps so every artifact exists before a later step references it.

Typical dependency order for a developer tutorial:

1. Prerequisites (workspace, connected account, API key scopes, SDK/CLI install)
2. Read workspace state (for example, list connections via `connections.get`)
3. Prepare inputs (for example, upload media via `media.initiateUpload` -> `PUT` -> `media.completeUpload` or `media.fromUrl`, or run `posts.validate`)
4. Mutate state (create draft with `mediaIds`, submit for review, schedule, or propose ad Change Sheet)
5. Observe outcome (poll `posts.get`, receive Standard Webhook, or stream SSE `posts.watch`)
6. Handle failure or cleanup (retry failed target, cancel test post, or note human-only approval)

Typical dependency order for an app guide:

1. Navigation entry point / keyboard shortcut
2. Core task steps in exact on-screen order
3. Optional overrides, per-network rules, or approval handoff
4. What happens after completion (status changes, retries, notifications)

Rule: never instruct the reader to reference a `mediaIds` entry, `postId`, `socialAccountId`, or `PEAL_WEBHOOK_SECRET` before the step that creates or retrieves it.

## Step 2: Draft the MDX Page

Create the page at its target path:

- App guide: `packages/site/src/content/docs/guides/<name>.mdx`
- Developer tutorial: `packages/site/src/content/docs/developers/<name>.mdx`
- Agent tutorial: `packages/site/src/content/docs/agents/<name>.mdx`

Follow the general Astro 7 MDX, snippet, and prose rules in [writing-docs/reference/mdx-patterns.md](../../writing-docs/reference/mdx-patterns.md) and [writing-docs/reference/prose-and-checks.md](../../writing-docs/reference/prose-and-checks.md), plus these tutorial-specific rules:

- **Step structure:** Wrap ordered implementation steps in `<StepList>` with plain Markdown `###` headings (see [reference/tutorial-conventions.md](tutorial-conventions.md)).
- **First-use concept definitions:** The first time a Peal concept appears (Workspace, Connection, Post/Part/Target, Media Upload, Review Batch, Change Sheet, Spend Cap, Standard Webhooks, SSE `/watch`, MCP human-only boundary, 2-container self-hosting), introduce it concisely using [reference/concept-definitions.md](concept-definitions.md) and link to its canonical docs page. Do not repeat the definition in later steps.
- **Verify-as-you-go checks:** End major steps with a short concrete check showing what appears in the app, terminal, or JSON response.
- **Cloud and self-hosting clarity:** Mention the self-hosted URL note once near the top (replacing `https://api.peal.social` with your server address, `PEAL_BASE_URL`, `baseUrl` (TypeScript), or `base_url` (Python) for SDKs, `PEAL_API_URL` for CLI, or `<your-url>/api/mcp` for MCP).

## Step 3: Register Navigation and Header Art

1. **Navigation (`packages/site/src/lib/docs-nav.ts`):**
   - Add `{ icon: "<pealIconName>", id: "<section>/<name>" }` (with optional `label`) in the right section and group.
   - Verify the page ID appears **exactly once** across `docsNav` (`packages/site/test/docs.test.ts` fails on duplicates or omissions).
2. **Header art (`packages/site/src/lib/docs-art.json`):**
   - Add a 2,160-character encoded string (60 columns × 36 rows, where each character is `ALPHABET[brightness * 4 + tone]`; see `packages/site/src/lib/docs-art.ts` — do **not** base64-encode the grid) keyed by the exact page ID (`"<section>/<name>"`) so `docs-art.ts` renders header artwork on the page. Missing art fails silently, so verify visually.
3. **Screenshots (if applicable):**
   - Place light and dark `.webp` captures (1280px wide) in `packages/site/public/docs/screenshots/<name>-light.webp` and `<name>-dark.webp`, and reference them via `<Screenshot name="<name>" height={...} alt="..." />`.

## Step 4: Run Full Validation

Run from the repository root and fix every error before finishing:

```bash
bun run docs:check && bun run docs:impact
bun run --cwd packages/site build
bun run --cwd packages/site test
bun run site:check
bun run site:smoke
bun run verify
```

See [writing-docs/reference/prose-and-checks.md](../../writing-docs/reference/prose-and-checks.md) for what each docs and site check enforces.

Before finishing, also run the live browser checks required by `AGENTS.md` on the rendered tutorial page:

- Verify via both `@effect/ui-devtools` MCP (`http://127.0.0.1:4774/mcp`) and `chrome-devtools-cli`.
- Inspect desktop and 390px mobile viewports in both light and dark themes (confirm header art, `<StepList>`, code tabs, and screenshots render cleanly).
- Confirm zero console errors, zero network errors, and clean LCP/a11y checks.

## Step 5: Clean Up

Remove any temporary notes or scratch test files from the working tree (never commit temporary step outlines). Verify `git status` contains only the intended tutorial page, nav/art registration, screenshots (if any), and any related doc updates.
