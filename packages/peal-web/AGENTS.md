<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Local dev & commands

- Open local `next dev` at `http://localhost:3001`: `next dev` serves its scripts only to
  `localhost`, so pages opened on `127.0.0.1` never hydrate.
- Internal folders import each other via `package.json` `#…` subpath imports (`#messages/*` points
  at the message catalogues). See [`MIGRATION.md`](MIGRATION.md) for the domain API migration map.

## API & proxy boundaries

- **Domain models (`#api/domain.ts`):** Client code calls typed clients (`domainApis`, `clientsAt`)
  with `liveView` (HTTP read then live subscription; keeps last state on refusal) and `sendOnce`
  (reuses a command ID on lost answers, then `UnknownOutcome`), scoped with `inWorkspace`. Word
  refusals from the `Refusals` catalogue (`RefusalLine`, `useRefusalText`, `#api/refusals.ts`).
- **Server Components:** Read domain views via `serverClients(cookie)` (`#api/server-clients.ts`,
  direct to `PEAL_API_URL`, reads only), the signed-in user via `currentUser()` (`#auth/session.ts`,
  cookie cache off) or `currentUserOrNone()`, extra account facts via `accountFacts()`
  (`#auth/account-facts.ts`, `GET /api/me`), and workspace role/grants via `viewerOf`/`membershipOf`
  (`#workspaces/membership.ts`).
- **Plain server routes & staff:** Call non-model server routes (social/ad OAuth, connect links,
  billing checkout/portal) with `callRoute` (`#api/server-route.ts`, sends cookie + `peal-workspace`
  header, decodes via Schema). Staff console pages (`admin`) call `/staff/<model>/<call>` and plain
  staff routes via `#api/staff.ts` (`staffCommand`, `staffQuery`, `staffView`, `staffGet`,
  `staffPost`; browser commands go through `/api/staff/*`); never call Better Auth's admin routes.
- **Proxy (`src/proxy.ts`):** Keep `/api/*`, `/.well-known/oauth-*`, `/api/rpc/<api>` →
  `/rpc/<api>`, and `/api/staff/<model>/…` → `/staff/<model>/…` forwarding in `src/proxy.ts` (reads
  `PEAL_API_URL` per request), never in `next.config.ts` (Next bakes config rewrites at build time).
  Keep `isRefusedPath` (`#api/path-spelling.ts`) returning 400 on encoded slashes/backslashes and
  semicolons (prevents cloudflared dot-segment traversal around Access).

## Effect Atom & reactivity

- `AppRegistryProvider` wraps `RegistryProvider` with `renderRegistry` (`#api/registry.ts`), which
  holds unsubscribed atoms created during Next.js pre-commit renders for `renderHoldMs` (10s) so
  requests are not cancelled before commit.
- Never set `defaultIdleTTL` on the registry or `timeToLive` on atoms: pages rely on reads dropping
  with their last subscriber so revisiting a page fetches fresh data.
- Invalidate reads after writes via `Reactivity.mutation` (`…Changed` keys), but never invalidate a
  key read by a still-mounted deleted item (it would re-fetch and be refused).
- Mutation atoms are not concurrent (a second call interrupts the first): serialize sequential
  actions with `oneAfterAnother` (`#review/decision-queue.ts`) or `oneAtATime`
  (`#posts/one-at-a-time.ts`).

## Auth, sessions & browser storage

- **Better Auth (`#auth/client.ts`):** `authClient` omits the organization plugin (workspaces belong
  to the access model). During an OAuth authorization it attaches the signed query to every POST and
  resumes authorization after any call that sets the session cookie; use plain `setActiveWorkspace`
  (`#auth/active-workspace.ts`, `POST /api/oauth/workspace`) so switching workspaces does not resume
  OAuth. Never set the two-factor client plugin's `twoFactorPage` (challenges run inline in
  `sign-in-form.tsx` to preserve the OAuth signed query).
- **Person changes & sign-out:** Kept-alive atoms (agent chats/drafts) live for the tab's lifetime.
  Whenever the signed-in person changes (sign-in, sign-out, impersonation start/stop), reload the
  next page via `loadAnew`/`useLoadAnew` (`window.location.assign`), never `router.push`, and notify
  other tabs via `tellOtherTabs` (`peal.session-news`). Every sign-out must go through `useSignOut`
  (`#auth/use-sign-out.ts`, the only place allowed to call `authClient.signOut` or
  `forgetConversation`).
- **Per-person browser storage:** Key workspace-scoped `localStorage` data by user and workspace via
  `#auth/person-storage.ts` (`peal.<kind>.<userId>.<workspaceId>`) with a required `userId` prop;
  register every new kind in `KeptKind` and `keptKinds` so account closure (`forgetPersonKeys`)
  clears it.
- **Safe redirects:** Validate `next` with `nextPathOf` (`#auth/next-path.ts`), which rejects server
  routes (`/api`, `/.well-known`), app route handlers, dots, `%`, backslashes, `//`, control chars,
  and stacked locale prefixes. Add any new root route handler to its `notPages` list.

## Routing, navigation & i18n

- **Locales & catalogues:** English is default at `/` (no prefix), French at `/fr`. Navigate only
  with `#i18n/navigation.ts`, never `next/link`. Put all user-facing copy in `messages/en.json`
  (reference) and `messages/fr.json` with identical keys and ICU arguments (no string concatenation).
- **Workspace paths:** Build workspace URLs via `workspacePath(id, rest)` on the server and
  `useWorkspaceHref()` in client components (`components/shell/workspace-addresses.tsx`), never by
  hand. Add every new top-level static segment under `src/app` to `reservedWorkspaceSlugs`
  (`#workspaces/workspace-slug.ts`, enforced by `test/shell/reserved-segments.test.ts`).
- **Shell & metadata:** Register workspace pages in `#shell/navigation.ts` (`navigationOf`,
  including `breadcrumb.trail` for nested pages — never add ad-hoc Back links). The frame header
  owns the page's single `h1` (use `PageActions` and `PageTitle`, not a page-level heading). Export
  `generateMetadata = workspacePageTitle("<page>")` (`#shell/page-title.ts`).
- **Account language override:** Signed-in app pages (`isAppPath`) enforce the account's language
  using the `x-peal-page` header from the proxy only inside `(setup)` and `[workspaceId]` layouts
  (which validate locale + first segment against route params), never in the outer `(app)` layout.

## UI, hydration & testing

- Build screens from `peal-ui` (ui-sdk, never Base UI) and Tailwind theme tokens (light-only, no
  `dark:` classes; see [`DESIGN.md`](../../DESIGN.md)). `@shadcn/lint` treats `peal-ui` wrappers as
  styled, so put custom classes on your own screen element.
- Every scrolling container holding `sr-only` or absolutely positioned children must be `relative`
  so they scroll and clip with it. Keep dialogs viewport-bounded (`max-h-[90dvh]` scrolling) and
  check them at 320 px and 375 px in EN and FR.
- Guard browser-only values (time zone, current time, `localStorage`, live reads) behind
  `useHydrated`/`useMounted` so SSR HTML matches the first client render. Set
  `immediatelyRender: false` on Tiptap editors. Dates follow `ViewerTimeZone` and `ViewerHourCycle`
  (from the locale layout); pass `useTimeOptions()` when formatting times directly.
- Vitest runs on Node with no DOM: split UI into pure `*View` components that take links as
  props/children and never import `#i18n/navigation.ts` (which requires the Next runtime).

## Security, privacy & compliance guardrails

- **No raw HTML:** Render user, comment, review, DM, and AI text as plain text or React elements,
  never raw HTML. `AgentMarkdown` (`#agent/markdown.ts`) allows same-origin links only.
- **Measurement & PostHog:** Only `measurement/sdk.ts` dynamically imports `posthog-js` (keep
  `posthog-js` and `@posthog/*` root overrides in lockstep with `peal-ui`). Never configure PostHog
  replay authorized domains (the `/pulse` relay strips `Origin`/`Referer`). Mark CSS-background user
  content with `data-replay-block`. Client Components must import the measurement schema from
  `#auth/measurement-choice.ts`, never `#auth/account-facts.ts` (imports `next/headers`).
- **Shotstack Studio (`…/editor`):** Dynamically import only UI parts in `studio-engine.ts` — never
  `VideoExporter` or `./internal`. Keep `scripts/relay-studio-assets.ts` patching SDK asset fetches
  through `/studio-assets/<host>/…` on upgrades, and persist/export library media only as
  `peal:media/<id>` (swap for signed URLs in preview only).
- **Mandatory legal & policy copy:** Preserve the employee monitoring notice on `admin/legal` (Code
  du travail art. L1222-4), the statutory wording on `cancel`/`withdraw` (Code de la consommation
  L215-1-1, L221-21), `SignUpTerms` under every sign-up/provider entry, `GoogleAdsDisclosureView`
  before connecting Google Ads, and TikTok's creator/consent disclosure (`TikTokChannelOptions`).
- **Billing, ads, AI & idempotency:** Always read prices from the rate card (never hardcode a
  price). Never sum organic and paid metrics (`PaidSectionView`). Never auto-apply AI suggestions
  (always preview for accept/discard). Draw command/request/boost IDs once per user intent (never
  per click/retry). For `unconfirmed` inbox replies, private replies, or messages, offer only manual
  confirmation after checking the platform — never a resend.
- **Error reporting:** Build client/server error payloads only with `reportOf` (`#errors/report.ts`)
  so queries, IDs, and addresses are stripped before posting to `/api/client-errors`.
