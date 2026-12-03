# Docs (`peal-docs`)

The Blume documentation site. Read [`WRITING.md`](WRITING.md) (voice, humanizer
rules, code sample order: TypeScript SDK then `curl`) and [`DESIGN.md`](../../DESIGN.md)
(Docs section) before writing or changing pages.

## Structure & parity

- **Bilingual parity:** English lives in `docs/`, French in `docs/fr/` at the
  same paths, with identical headings, pinned `[#id]` anchors, components and
  code in the same order. Update both in the same change, then run
  `bun scripts/french-typography.ts` from this package for French spacing.
- **Tabs & ordering:** Each tab is a folder (`guides/`, `platforms/`,
  `developers/`, `self-hosting/`; loose root pages are Get started, ordered by
  `sidebar.order`). `meta.$.ts` orders a folder for both locales and sets its
  English label; `fr/<folder>/meta.ts` spreads it and sets the French label
  (a locale meta replaces the shared one).
- **One task per page:** One-sentence `description` (used in `llms.txt`), exact
  app/contract names and limits, never guessed. Move/delete a page by adding a
  redirect in `redirects.ts` (never `blume.config.ts`).
- **Dynamic variables & theme:**
  - Platform limits come from `peal-domain-publishing/Rules/PostText` via
    `platform-variables.ts` (`{{platform-<slug>-<field>-<locale>}}`); a new
    platform needs an entry there and a page in `platforms/`.
  - **Plans and billing** (`docs/guides/workspace/billing.mdx`) reads
    `peal-contract/rate-card` via `pricing-variables.ts` (never type a figure):
    USD in all locales, showing prices excl. and incl. French VAT,
    `comingMeters`, and `pricingExamples` (part-month `accountsCharge`).
  - `theme.css` maps Blume tokens to `peal-ui`'s `tokens.css`; add no custom
    docs colors.

## Components & icons

| Content                                       | Use                                                           |
| --------------------------------------------- | ------------------------------------------------------------- |
| Ordered steps                                 | `<Steps>` with `<Step title="…">`                             |
| Homogeneous items / fields / settings / codes | list or table (names in code)                                 |
| Same task via API, CLI, MCP or SDK            | `<Tabs>` / `<CodeGroup>` (`curl`, CLI, TypeScript…)           |
| Request and response                          | two language-fenced code blocks                               |
| Warnings, money, data loss / asides           | `<Callout type="warning">` / `info`                           |
| Next steps, landing pages                     | `<CardGroup cols={2}>` of `<Card title href icon>`            |
| Optional detail, edge cases, limits           | `<Accordion>` / `<AccordionItem title="…">` or `<Expandable>` |
| Coding agent / AI prompt                      | `<Prompt>`                                                    |
| System flow (when shorter than prose)         | `mermaid` block                                               |

Fence every code block with a language. Every page needs `sidebar.icon` (Lucide
names matching `peal-web`'s `components/shell/sidebar-view.tsx`); platform pages
use marks from `public/platform-marks/` (`scripts/platform-marks.ts`).

## Build, env & checks

- Every docs target depends on `peal-contract:generate`. `nx run peal-docs:test`
  runs `blume validate --strict`, French typography checks, and `scripts/` tests
  (`samples`, `redirects`, `external-docs`).
- **Never run `blume build` or `blume check` while `blume dev` is running** in
  this package — they share `.blume/` (typecheck uses `--isolated`). Leave
  Blume's TypeScript 6 alone.
- Build settings are optional (unset/empty disables): `DOCS_SITE_URL`,
  `DOCS_APP_URL`, `DOCS_POSTHOG_*`, `DOCS_PRIVACY_URL`, `DOCS_ASSISTANT_MODEL`
  (switches `dist/` to the Node server `docs` image instead of static files) and
  `DOCS_TURNSTILE_SITE_KEY`. Nx hashes them from the process environment only,
  not `.env` files — export them or pass `--skip-nx-cache`.
