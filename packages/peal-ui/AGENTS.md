# peal-ui

Design system shipped as source files compiled by `peal-web`, `peal-site`, `peal-blog`, and
`peal-docs`. Read [`DESIGN.md`](../../DESIGN.md) before changing any component or token.

## Components, recipes, tokens & testing

- **Three-layer shared architecture:**
  - `src/styles/tokens.css` (and `globals.css`): light-only design tokens mirroring `DESIGN.md`
    (checked by `nx run peal-ui:test`).
  - `src/recipes/*`: framework-agnostic `cva` variants and Tailwind class recipes (zero React and
    zero Effect UI imports), shared by both renderers so Astro and Effect UI never drift.
  - `src/components/*`: React/Astro components for `peal-site` and `peal-blog`, pairing shadcn/ui
    styling with ui-sdk (`@ui-sdk/react`, `@ui-sdk/core`; never `@base-ui/react` or
    `@ui-sdk/core/web.css`). Read `.local/references/ui-sdk` (`packages/core/skills/ui-sdk` and
    `apps/docs/content/docs/react`) before building or updating a component.
  - `src/effect/*`: Effect UI bindings (`effect/ui/html` and `effect/ui/kit`, plus `icon`,
    `peal-mark`, and `brand-mark`) for `peal-web`, consuming the same `src/recipes/*`.
- **Adding a shadcn component:** Run `bunx shadcn add <name>` in `packages/peal-ui` (uses
  `components.json`, style `base-nova`). Replace every Base UI part with the matching ui-sdk part
  and map classes to ui-sdk `data-*` state attributes (use `data-[selected]:` for bare
  `data-selected`, since shadcn's `data-selected:` checks `data-selected="true"`). Fix the `cn`
  import to `../lib/utils` and sibling imports to `./`, convert function components to arrow
  functions, accept all user-facing strings (e.g., dialog close labels) as props, and run
  `bun run fix`. Note: `@shadcn/lint` treats `peal-ui` wrappers as styled, so consumers place custom
  classes on their own elements.
- **Hidden native inputs:** ui-sdk renders an absolutely positioned visually hidden native input
  beside checkboxes, switches, and selects. Wrap them in a `relative` box (`checkbox-control`,
  `switch-control`, `select-control`) so the input does not lay out against a distant ancestor or
  stretch past a scrolling panel's fold, and add any new such component to
  `test/hidden-inputs.test.ts`. Checkbox/switch boxes act as `peer` (`peer-has-disabled`). Select's
  wrapper is a `span` styled `block` that receives `Select`'s `className`: in flex rows, put
  row-relative widths (`w-full sm:w-48`, `flex-1`) on `Select` and `w-full` on the trigger (fixed
  widths like `w-44` may stay on the trigger).
- Tests run under Vitest on Node without a DOM: keep logic in pure functions and DOM glue thin.

## Site consent & measurement (`src/lib/site/`)

- Shared by the site, docs, and blog (`<peal-consent>` styled with plain CSS in
  `src/styles/consent.css` on tokens, since docs do not compile Tailwind classes).
- `peal.consent` (`1.<a|r>.<day>`, 183 days) is the single source of truth; the notice writes it
  and dispatches `peal:consent`, and measurement aligns PostHog consent on every load (cookieless
  until accepted).
- Only `measurement/sdk.ts` imports `posthog-js` (slim, no-external build), behind a dynamic import
  (enforced by test). Bump `posthog-js` together with `peal-web` and root `@posthog/*` overrides.
- All events pass `sanitize.ts`'s allowlist (IDs, enums, numbers, booleans, queryless path, referrer
  domain, campaign labels; tested against the server's `refusedKeyWords`). Event names are
  append-only — add, never rename.
- Gzip budgets (verified by e2e on the site build): up-front script + static imports `<= 2 kB`,
  consent notice (code, art, styles) `<= 10 kB`, measurement chunk `<= 70 kB`.
- Keep `consent/start.ts` and `consent/element.ts` in `package.json` `sideEffects` so bundlers do
  not tree-shake them.

## Support chat (`src/lib/support/`)

- Shared `<peal-support>` launcher across app, site, docs, and blog (`src/styles/support.css`).
  Load Crisp's script lazily — only when the launcher or `[data-support-open]` is clicked, or when a
  Crisp conversation cookie exists (`conversationCookieSeconds` is tested against `supportCookie`).
  App sign-out calls `forgetConversation` (`session:reset` if loaded, plus cookie expiration).
- Only `data-source="app"` identifies users, sending `GET /api/me`'s HMAC-SHA256 `emailSignature`
  (`["set", "user:email", [email, signature]]` when `PEAL_CRISP_IDENTITY_SECRET` is configured).
- Theme Crisp in `support.css` via `.crisp-client` CSS variables and state attributes
  (`[data-chat-status]`, `[data-maximized]`), never hashed class names; re-verify after Crisp
  upgrades.
- Do not import Effect or `peal-contract` in the launcher (`< 4 kB` gzip including styles). Keep
  `support/launcher.ts` and `support/start.ts` in `package.json` `sideEffects`.

## Pixel glow & email art

- `src/lib/pixel-glow.ts` holds pure geometry shared by `components/pixel-glow.tsx` and
  `scripts/email-art`, which writes assets directly into `packages/peal-emails/src/assets/` by path
  (avoiding a package dependency that would tie server builds to UI changes).
- After changing `pixel-glow.ts`, `icon.svg`, or `tokens.css`, run `bun nx run peal-ui:email-art`
  and commit the generated files. The generator encodes GIF, PNG, and deflate deterministically so
  `test/email-art.test.ts` can assert byte-exact output (`header.gif <= 200 kB`, each PNG `<= 4 kB`).
