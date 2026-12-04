# peal-e2e

Browser end-to-end journeys (`@e2e-dev/web`). `scripts/serve.ts` spawns `Dev.ts`, `packages/peal-web/src/server.ts`, `peal-site`, a PostHog stand-in, and Mailpit.

## Writing reliable journeys (non-obvious pitfalls)

- **Mailpit URL:** Read `.e2e/mailpit-url` via `run-files.ts`, never `process.env.MAILPIT_URL`.
- **Eventual consistency after writes:** Navigate via in-app links rather than `app.open(...)` immediately after mutations, and wait for `settled` after full page reloads.
- **Async layout stability:** Wait for upper async sections to render before opening lower dropdowns/menus.
- **Toasts & popovers:** Locate toasts inside `region "Notifications"`; press `Escape` to dismiss lingering popovers before interacting underneath.
- **ui-sdk trigger menus:** Use `browser.keyboard` rather than raw `fill` on capture-phase trigger menus.
- **Measurement specs:** Use `asPerson` so the bot user-agent doesn't suppress analytics.
- **Selectors:** Use accessible roles/labels, never AI selectors or brittle CSS class selectors.
- **Signed-in locale:** Account locale overrides URL/browser locale once signed in.
