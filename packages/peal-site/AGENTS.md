# Marketing site (`peal-site`)

Astro marketing site for `peal.social`. Read [`DESIGN.md`](../../DESIGN.md) and
[`packages/peal-docs/WRITING.md`](../peal-docs/WRITING.md) before changing copy
or screens. Light-only.

## Content & invariants

- **Pricing (`src/pages/[...locale]/pricing.astro`, `src/pricing.ts`):** Reads
  `peal-contract/rate-card` and never types a figure (`test/pricing.test.ts`):
  USD in every language with no exchange rate, prices shown excluding VAT with a
  single French VAT note at the rate card's rate, `comingMeters` for pending
  meters, and a calculator using the contract's sums (`test/graduated.test.ts`).
  Legal pages point to the pricing page for figures.
- **Strings & shared chrome:** Site copy lives in `src/i18n/messages.ts`.
  Header and footer strings/links (shared with `peal-blog`) live in
  `packages/peal-ui/src/lib/site/` as plain TypeScript (no Astro).
- **Legal documents (`src/content/legal/<locale>/<document>.md`):** Listed on
  `/legal` (`src/legal-page.ts`). Terms and legal notice must name the consumer
  mediator (**SAS Médiation Solution**, membership `MS/26/F10D6096`) per the
  French Consumer Code. Legal pages publish in force: use `draft: true` (banner
  and `noindex`) only when the owner asks to hold one back, leave no notes to
  counsel, and never replace `[bracketed placeholders]` with guesses (omit the
  sentence and say so).
- **Privacy retention table:** Must match `peal-contract/data-processing` in
  both languages (`nx run peal-site:test` enforces it): update the registry
  first, then the table.
- **Changelog (`/changelog`, per-locale RSS):** Lives on the site, never in
  docs. Add `src/content/changelog/<locale>/<YYYY-MM-DD>-<slug>.md` in every
  locale in the PR before release; its English `post` auto-publishes to Peal's
  accounts once on production deploy (`scripts/app-release.ts`).
- **Security contact:** `public/.well-known/security.txt` (`security@peal.social`);
  extend `Expires` by a year before it lapses.

## Code, build & dev

- **TypeScript 7 & `.astro`:** TS 7 does not read `.astro` files and
  `astro check` refuses it — keep page logic in typed `.ts` modules and `.astro`
  files thin. Name files in `kebab-case`.
- **Optional build env vars:** `SITE_URL`, `SITE_DOCS_URL`, `SITE_APP_URL`,
  `SITE_DISCORD_URL`, `SITE_POSTHOG_*` (unset or empty turns each feature off).
  Nx hashes them from the process environment only, not `.env` files — export
  them or build with `--skip-nx-cache`.
- **Local dev:** Run with `nx run peal-site:dev`, which sets
  `ASTRO_DEV_BACKGROUND=0` so Astro does not detach when invoked by an agent.
