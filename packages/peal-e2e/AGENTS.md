# End-to-end tests (`peal-e2e`)

## Running & environment

- Run `bun nx run peal-e2e:e2e` (uncached; builds `peal-web` and
  `peal-site:build-e2e` to `dist-e2e` first). No database or dev stack is
  needed.
- `scripts/serve.ts` starts `packages/peal-server/src/Dev.ts` (all models in
  memory, fake platforms/inbox/sites/ads/payment/bucket, `PEAL_TEST_ROUTES=on`,
  `AUTH_REQUIRE_EMAIL_VERIFICATION=true`, unbilled), `next start`, the marketing
  site (`scripts/site.ts`), and a PostHog stand-in (`scripts/posthog.ts`) on
  free ports, stopping all on exit. Never pass `--hostname` to `next start`
  (binding `127.0.0.1` causes every page to redirect to itself).
- **Mailpit & env:** Uses `SMTP_URL` / `MAILPIT_URL` if provided (as in CI),
  otherwise `serve.ts` starts a Mailpit container in Docker and removes it on
  exit. The runner only forwards `PATH`, `HOME`, temp dirs, `env`, and
  `inheritEnv` from `e2e.config.ts` — add any needed shell variable to
  `inheritEnv`. Journeys must read `.e2e/mailpit-url` (never env vars) so they
  hit the Mailpit the server uses.
- **Browser & media:** Install Chromium via
  `packages/peal-e2e/node_modules/.bin/e2e-web install chromium` (`--with-deps`
  in CI). `ffprobe` must be on `PATH` for video probes.

## Writing reliable journeys

- **Exact locators only:** Use `screen` and `expect` by role and label (no LLM
  selectors); scope to `main`, `banner`, or a named `navigation` when names
  repeat.
- **Setup & state:** Sign up a fresh synthetic user per run (`credentials.member`),
  confirm via Mailpit, and enter the workspace through `openedWorkspace` (skips
  channel setup). Use `/test/*` routes (`testRoute`) for staff/session/fake
  platform hooks and domain APIs (`clientAt`) for media/posts/links. Fake
  platforms reach nobody, and analytics never sweeps during e2e.
- **Signed-in locale:** Authenticated pages render in the account's language
  regardless of URL (`/fr/…` opens in English for an English account). Switch
  via preferences or `setAccountLanguage`.
- **Eventual consistency:** Lists read publishing/blogs indexes that trail
  writes; the web app waits for its own tab's writes (`#publishing/written.ts`,
  `#articles/api.ts`), not fresh page loads. After writes, navigate to lists via
  in-app links (sidebar, breadcrumb) rather than `app.open`.
- **UI flakiness rules:**
  - Wait for `settled` (`tests/support/settled.ts`) after full page loads (e.g.,
    sign-in/sign-out) before typing so React does not wipe input.
  - Wait for upper async sections to render before opening a dropdown/list below
    them (prevents "element is outside of the viewport").
  - Locate toasts inside `region` "Notifications" (the live region keeps text
    after a toast disappears).
  - Dismiss lingering menus/popovers with `press("Escape")` before reading the
    page behind them.
  - Type into ui-sdk trigger menus with `browser.keyboard`, not `fill`
    (capture-phase key handlers).
  - Use `asPerson` in PostHog measurement tests (the SDK drops bot user-agents).
  - `page-loads` captures console errors via an init script (the runner exposes
    no console API).

## CI & debugging

- CI runs Chromium in three shards (`e2e run --shard`) whenever Nx marks
  `peal-e2e` affected (`peal-server`, `peal-web`, `peal-site` are implicit
  dependencies in `scripts/ci-plan.ts`).
- Inspect failures under `packages/peal-e2e/.e2e/` (report, traces,
  screenshots, and server/web output in `.e2e/logs/app.log`).
