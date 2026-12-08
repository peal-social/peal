# Structure, Blume Components, Diagrams & AI-Readiness

`packages/peal-docs` runs on **Blume 2.2.7** (Astro 7 + Tailwind CSS v4 + MDX +
Shiki + Mermaid + Scalar OpenAPI parser) styled with Peal's shared design
tokens (`packages/peal-ui/src/styles/tokens.css` and `DESIGN.md`).

## Blume & Peal Design System components

Use Blume's built-in MDX components and Peal's custom components consistently:

| Component                                         | When to use                                                 | Notes                                                                                                                            |
| ------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `<CardGroup cols={2}>` + `<Card title href icon>` | Section hub navigation & "Next steps" choices               | Keep descriptions to 1 crisp sentence; icons must be valid Lucide names                                                          |
| `<Steps>` + `<Step title>`                        | Linear 3–5 step setup or quickstart procedures              | Never nest `<Steps>` inside `<Steps>`                                                                                            |
| `<Tabs syncKey="...">` + `<Tab title>`            | Synchronized alternatives (`TypeScript SDK`, `CLI`, `cURL`) | Use distinct `syncKey` values (`api-client` vs `ui-surface` vs `pkg-manager`) so switching API tabs never clobbers UI guide tabs |
| `<CodeGroup>`                                     | Compact multi-language code switchers                       | Label every fence (`ts TypeScript SDK`, `bash cURL`, `sh CLI`)                                                                   |
| `<Callout type="info\|warning" title>`            | Irreversible warnings or subtle invariants                  | Never use consecutive callouts; text must clear WCAG AA in both themes                                                           |
| `<Prompt description actions={["copy"]}>`         | Copy-pasteable coding-agent onboarding prompts              | Place near the top of Overview, PealAPI hub, and API quickstart                                                                  |
| `<Changelog date version tags>`                   | Release entries on `type: changelog` pages                  | Generated via `scripts/sync-changelog.ts` from `peal-site/src/content/changelog/{en,fr}`                                         |
| `<Diagram variant="..." caption="..." />`         | Zero-JS Peal-styled architectural SVG diagrams              | Registered in `components.ts` and serialized to text/Mermaid in `agents.markdownComponents`                                      |

### Peal Design System token rules (`DESIGN.md` & `theme.css`)

- **Dual-theme tokens only:** Never use Tailwind `dark:` utilities or hardcoded
  colors in custom docs components. Consume CSS variables from
  `peal-ui/styles/tokens.css` (`--background`, `--surface-1`..`--surface-4`,
  `--border`, `--hairline-strong`, `--ink`, `--ink-muted`, `--ink-subtle`,
  `--brand`, `--brand-text`, `--brand-tint`, `--success-*`, `--warning-*`,
  `--destructive-*`, `--code-*`).
- **Light & dark anchors:** Light canvas `#fafaf9` / surface `#ffffff` / ink
  `#0c0a09`; dark canvas `#090a0f` / 4-step charcoal `#101219`–`#222636` / ink
  `#f5f5f4`. Solid brand fills use `#415eee`; dark links and emphasis use
  `--brand-text` (`#8da4ff`) to clear WCAG 2.1 AA (`>= 4.5:1`).
- **Typography:** Geist Sans (`cv01`, `ss03`) for prose/UI and Geist Mono for
  code, IDs, headers, and `<kbd>`. Headings cap at weight `600` (never `700+`).
- **Code syntax:** Shiki consumes `packages/peal-docs/code-theme.ts` mapped to
  `var(--code-*)` with zero bold/italic noise.

## Diagrams

Diagrams are expensive to maintain and easy to get wrong on mobile or dark
mode. Only add a diagram when it answers a structural question a reader would
otherwise get wrong.

### When to draw a diagram (and which kind)

| Question the section answers                                               | Preferred diagram                                                                                                     | Peal example                                                                                     |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| What states does an entity move through, including error/unknown branches? | State machine (`<Diagram variant="post-lifecycle" />` or Mermaid `stateDiagram-v2`)                                   | Post & target lifecycle (`draft -> scheduled -> publishing -> published / failed / unconfirmed`) |
| In what order do requests, signatures, and retries flow between systems?   | Sequence / flow (`<Diagram variant="webhook-flow" />` or Mermaid `sequenceDiagram`)                                   | Signed webhook delivery, dual-secret rotation, retry backoff, OAuth 2.1 PKCE                     |
| What lives inside what boundary, and who can reach what?                   | Boundary / containment (`<Diagram variant="partner-multitenant" />` or `<Diagram variant="platform-architecture" />`) | Partner home workspace -> customer workspaces -> hosted/BYO OAuth connect                        |
| How do media uploads move across API and object storage?                   | Sequence (`Client -> Peal API -> Signed S3 URL -> Complete -> Probe`)                                                 | 3-step media upload + `waitForMedia()`                                                           |

### When NOT to draw a diagram

- Do **not** draw decorative hero diagrams that repeat a bullet list.
- Do **not** draw a diagram for a single request/response endpoint (show the
  JSON instead).
- Do **not** put multi-sentence tables inside boxes.

### Diagram quality rules

1. **One idea per diagram.** If the caption needs "and also", split or cut.
2. **Use Peal's real domain names and values** (`Peal-Workspace`,
   `Idempotency-Key`, `webhook-id`, `unconfirmed`), never generic "Service A".
3. **Token-driven styling.** Both `<Diagram>` SVGs and `<blume-mermaid>` must
   read Peal CSS custom properties so they switch cleanly between light and
   dark themes with `>= 4.5:1` text contrast.
4. **Markdown / AI fallback.** Every custom `<Diagram>` variant MUST have a
   corresponding serializer in `blume.config.ts` (`agents.markdownComponents`)
   so `.md` pages and `llms-full.txt` expose a clean Mermaid or text version.
5. **Responsive & verified.** Keep flows compact (vertical or 2–3 columns max)
   so text never clips at `390px` mobile width. Run
   `.agents/skills/write-docs/scripts/diagram-check.mjs` across all 4 modes
   before committing.

## Sidebar ordering & navigation

- Top-level tabs are defined in `packages/peal-docs/blume.config.ts` under
  `navigation.tabs`:
  1. `Overview` (`/`)
  2. `PealCreative` (`/peal-creative`)
  3. `PealAPI` (`/peal-api`)
  4. `API Reference` (`/reference`)
  5. `Changelog` (`/changelog`)
- Folder-level ordering lives in `meta.$.ts` inside each section directory (and
  Order pages by reader journey:
  overview/quickstart -> core workflows -> reliability/security -> advanced
  integrations.
- Keep URLs flat and stable. Reordering a page in `meta.$.ts` changes the
  sidebar without breaking URLs.
- Use valid Lucide icon names in frontmatter (`sidebar.icon`).

## Redirects & contract link sync

Every time a page moves or is deleted:

1. Add **exact** redirect entries in `packages/peal-docs/redirects.ts` when public URLs need forwarding
   mapping old path -> closest live destination.
   - **Zero redirect chains:** if `A -> B` existed and `B` moves to `C`, update
     `A -> C` and add `B -> C`.
   - **Zero wildcards:** `scripts/redirects.test.ts` rejects wildcard patterns
     and verifies every destination resolves to a real page.
2. Grep `packages/peal-contract/src/docs-link.ts` (and `packages/peal-contract/src/*.ts`)
   for any OpenAPI `externalDocs` pointing to the old path and update it, then
   regenerate OpenAPI (`bun nx run peal-contract:generate`). Verified by
   `packages/peal-docs/scripts/external-docs.test.ts`.

## AI-readiness: Hierarchical `llms.txt`, `.md`, `Accept: text/markdown` & RSS

Peal's docs follow a two-tier "index of indexes" architecture so AI agents load
only the section they need:

1. **Root `/llms.txt`** (generated by `packages/peal-docs/scripts/generate-llms.ts`
   into `public/llms.txt`):
   - One-sentence product summary + routing preamble explaining that `.md`
     returns clean Markdown (or send `Accept: text/markdown`) and section
     `llms.txt` files list pages in each section.
   - Curated `## Start here` block (6–8 essential `.md` links: Introduction,
     API quickstart, Authentication, TypeScript SDK, Webhooks, Errors &
     idempotency, OpenAPI spec).
   - `## Documentation sections`: `/peal-creative/llms.txt`, `/peal-api/llms.txt`,
     `/reference/llms.txt`, `/changelog/llms.txt`.
   - `## Specifications`: `/api/v1/openapi.json` (and `/llms-full.txt`).
2. **Section-level `llms.txt` files** (`public/{peal-creative,peal-api,reference,changelog}/llms.txt`):
   - Uniform breadcrumb header pointing back to root `/llms.txt`.
   - One line per page with `.md` URL and concise 1-sentence description.
3. **Clean `.md` URLs & `Accept: text/markdown` negotiation**:
   - Blume emits `/<route>.md` for every page at build time.
   - Both production runtimes (`packages/peal-stacks/stages/app/docker/config/docs/serve.ts` for
     Node and `packages/peal-stacks/stages/app/docker/config/static/default.conf` for nginx)
     implement RFC q-value `Accept: text/markdown` negotiation returning
     `Content-Type: text/markdown; charset=utf-8`, `Vary: Accept`, and
     `x-markdown-tokens`.
   - Constraint reminder: `serve.ts` may import `node:*` built-ins ONLY; nginx
     `default.conf` must repeat `Strict-Transport-Security` and security
     headers inside every `location` block that uses `add_header`.
4. **Changelog RSS (`/changelog/rss.xml`)**:
   - Emitted automatically by Blume from `type: changelog` pages ONLY when
     `DOCS_SITE_URL` (`deployment.site`) is configured.
   - Includes `<link rel="alternate" type="application/rss+xml">` autodiscovery
     in the HTML `<head>`.
   - Verify after every build with
     `.agents/skills/write-docs/scripts/check-llms-and-rss.mjs`.
