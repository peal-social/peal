<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Web front

- The app calls the domain models' Apis ([`MIGRATION.md`](MIGRATION.md)
  is the map and the list of what the server does not answer yet). Every
  screen is ported:
  - Pages call the models through their typed clients (`src/api/`,
    `domainApis` and `clientsAt` in `#api/domain.ts`): `liveView` for a
    view (read once over HTTP, then followed live; the last state stays
    when the live read is refused), `sendOnce` for a command (its own
    command id, the same one again when the answer is lost,
    `UnknownOutcome` after), each call naming its workspace with
    `inWorkspace`. Refusals are worded from the `Refusals` catalogue
    (`RefusalLine`, `useRefusalText`, `#api/refusals.ts`). Server
    Components read with `serverClients(cookie)`
    (`#api/server-clients.ts`, straight to `PEAL_API_URL`, reads only).
  - Server Components read the person with `currentUser()`
    (`#auth/session.ts`, Better Auth's `get-session` with the cookie
    cache off, so the active workspace is fresh), what the server keeps
    beside the session with `accountFacts()` (`#auth/account-facts.ts`,
    `GET /api/me`: `hasPassword` and the measurement choice), and a
    workspace with `viewerOf` or `membershipOf`
    (`#workspaces/membership.ts`, the access model's `Members` view with
    the visitor's cookie): a role, and the permissions each model's
    `grants` give it (`#workspaces/permissions.ts`). Permissions are the
    models' names (`social-accounts:read`, `inbox:read`,
    `messages:read`, `post:schedule`…).
  - A workspace's addresses name its id; the switcher, `/` and the OAuth
    picker offer the workspaces this browser knows the person in
    (`#workspaces/known.ts`), each checked against the access model.
  - The server's plain routes that talk to a platform or the payment
    provider (connecting a social account, connect links, ad network
    sign-ins, checkout, the billing portal) are called with `callRoute`
    (`#api/server-route.ts`): an Effect on the app's origin with the
    cookie and the `peal-workspace` header, its answer decoded with
    Schema, a refusal a `RouteRefused` of the route's kind. A channel is
    the social accounts model's account (`#channels/accounts.ts`:
    `Channel`, `rosterAtom`), a file of the library the media model's
    (`#media/media.ts`: `Media`, its name and description from its
    `Details`).

- Build screens from `peal-ui` components and Tailwind classes; add no other
  stylesheet, but for the Studio SDK's look (`studio.css`, with the
  editor).
- peal-ui's components are shadcn/ui's look on ui-sdk (`@ui-sdk/react`, on
  `@ui-sdk/core`), which gives their unstyled behaviour (keyboard, focus,
  selection, popups, ARIA), as it does for what peal-ui does not cover:
  nothing imports Base UI. Its clone in `.local/references/ui-sdk` is the source of
  truth: before using it, read the skill in `packages/core/skills/ui-sdk`,
  then the React pages in `apps/docs/content/docs/react` (`components/`
  holds one per component). To build a new component, also read
  `apps/docs/content/docs/core` and `react/rendering.mdx`. Style its parts
  as shadcn/ui's are, with peal-ui's theme tokens and Tailwind classes on
  their `data-*` state attributes; never import `@ui-sdk/core/web.css`, its
  default look.
- Add a shadcn component by running `bunx shadcn add <name>` in
  `packages/peal-ui`, which reads its `components.json`. Its style
  (`base-nova`) writes the component on Base UI: put the matching ui-sdk
  part in place of each Base UI one, its classes on ui-sdk's state
  attributes (a bare `data-selected` takes `data-[selected]:`, as shadcn's
  `data-selected:` reads `data-selected="true"`), and add no
  `@base-ui/react`. Point the component's
  `cn` import (the CLI writes `"cn"`) at `../lib/utils` and its sibling imports
  at `./`, rewrite function components as arrow functions, take every
  user-facing string (labels such as a dialog's close button) as a prop, then
  run `bun run fix`. `@shadcn/lint` proves a wrapper classless only around
  Base UI, so it reads every peal-ui wrapper as styled: classes on an
  element a peal-ui part renders go on a component of the screen's own.
- Use theme tokens (`text-muted-foreground`, not `text-gray-500`) and
  component variants and sizes rather than restyling a component; the
  `@shadcn/lint` rules check pages against peal-ui. Peal is light only
  ([DESIGN.md](../../DESIGN.md)): write no `dark:` class.
- Pages live under `src/app/[locale]/`: the auth pages (`signup`, `login`,
  `confirm-email`, the confirmation email's page, with `verify-email`
  kept for older links, `forgot-password`, `reset-password`,
  `invitations/[id]`), the contract functions anyone reaches (`cancel`,
  `withdraw`, and `contract-request`, the page of the link emailed to a
  request's address), the OAuth pages (`device`, `oauth/workspace`,
  `oauth/consent`), the platforms' redirect URI
  `connect/[platform]/callback` (which shows the account picker when a
  sign-in reached several accounts, and finishes a connect link's
  sign-in when the tab came through one), `connect/wordpress-com/callback`,
  the ad networks' `connect/ads/[network]/callback`, the hosted connect
  link page `connect/link`, Meta's data deletion status
  `data-deletion/[code]`, the page behind a review link `review` (no
  sign-in, noindex; the token is the address's fragment, read in the
  browser), and the signed-in app at the root, in the `(app)` route
  group: `/` (it opens a workspace, or shows the setup page, below) and
  `create` (the setup page for another workspace), both in the `(setup)`
  route group, `[workspaceId]` (the workspace's home: connecting
  channels and assistants, a quickstart), `…/agent` and
  `…/agent/[chatId]` (the agent, for assistant:use), `…/platforms`
  (PealAPI's, for social-accounts:read), `[workspaceId]/channels` with
  `channels/new` and `channels/new/[platform]`, `…/media`, `…/analytics`
  (analytics:read), `…/inbox` (a split view, its layout the list, for
  `inbox:read`: not-found otherwise, as for staff acting as a member)
  with `…/inbox/[threadId]`, `…/inbox/reviews/[threadId]` and
  `…/inbox/messages/[conversationId]` beside it, `…/ads` (ads:read),
  `…/posts` (every post, whatever its state, for post:read and
  social-accounts:read; its tabs are the drafts and the posts that need
  an approval, and `…/drafts` and `…/approvals` only redirect to them;
  with `?layout=calendar`, the calendar, which `…/calendar` only
  redirects to, its query kept), `…/posts/import` (a CSV file's posts,
  for post:schedule and post:read), `…/posts/new`, `…/posts/[postId]`,
  which opens a draft or a scheduled post in the composer, and shows a
  post that went out in `PostDetail` (each channel's status, attempts
  and reasons, with retry and confirm, and its analytics), `…/blogs` (the
  workspace's websites, for post:read and social-accounts:read),
  `…/blogs/[channelId]` (a website's articles, which the blogs model
  lists by website; a website disconnected since keeps a blog of its
  own, named as a disconnected channel, without New article),
  `…/blogs/[channelId]/new` and `…/blogs/[channelId]/[articleId]` (the
  article's editor; the address names the website for the breadcrumb,
  Blogs › site › article, and for the way back after a delete, and moves
  to the article's own website when it names another), `…/settings`
  (the workspace itself, with `members`, which holds inviting and the
  invitations waiting, `invitations` only redirecting there, `security`,
  `audit-log`, `short-links`, `tags`, `signatures`, `channel-sets`,
  `messages`, `assistant`, `queues`, `recycling`, `follow-ups`,
  `comment-rules`, `feeds`, `api-keys`, `webhooks`, `partner` and
  `agent`, the agent's skills, for assistant:use, with
  `agent/skills/new` and `agent/skills/[skillId]`) and `…/billing`.
  `…/editor` (the Studio's video editor, for assistant:use and
  media:upload). The person's own pages are
  every workspace's too, in its Settings: `…/settings/account` (their
  profile and data), `…/settings/account/preferences` (language, time
  format, measurement), `…/settings/account/security` (password,
  two-step verification, sessions, connected applications),
  `…/notifications` (their notifications across workspaces) and
  `…/settings/notifications` (which reach them by email); the account
  menu opens them in the workspace open. There is no personal area: no
  page across workspaces, no sidebar of the person's own. Each workspace
  stands alone, and the API has no overview, agenda or report across a
  person's workspaces to show.
- The staff console (`admin`) is on the models' `StaffApi`s, which the
  server publishes over plain HTTP at `/staff/<model>/<call>`
  (`#api/staff.ts`: `staffCommand`, `staffQuery`, `staffView`, each
  answer decoded with the model's own schemas through
  `Schema.toCodecJson`), and on the server's own staff routes beside
  them for what belongs to no model (`staffGet`, `staffPost`: accounts,
  health, rate limits). The browser sends commands under `/api/staff/`,
  which the proxy forwards. It is for accounts whose roles hold `admin`,
  in their own session (`consoleVisitor`, `#staff/server.ts`); its pages
  read through `staffRead` with the visitor's cookie, which shows the
  not-found page to anyone the server refuses as staff, and its actions
  are `#staff/actions.ts` and `#staff/accounts.ts`, each model command
  under a command id made for the intent. Every staff action takes a
  reason (`ReasonField`, the models' `StaffReason`), but stopping an
  impersonation, and the staff's audit log keeps it with who and when.
  Refusals are worded from `Staff.errors` (`#staff/errors.ts`). Its
  pages (`StaffNav`):
  - `admin` is the System page (`SystemHealthView`,
    `components/staff/system-health.tsx`, reads in `#staff/health.ts`):
    `GET /staff/health` (whether the server can serve, its release,
    Effect Cluster's runners and the work they have waiting, the crons)
    and publishing's staff `Due` query (the posts due within the hour and
    those overdue, in every workspace).
  - `admin/workspaces` opens a workspace by its id or slug (there is no
    search across workspaces); `admin/workspaces/[workspaceId]` shows its
    name, slug and members (access's `Oversight`), its customer
    (billing's `Oversight`), its webhook endpoints by host and its
    deliveries (`EndpointsView`, `DeliveriesView`), what staff did to it
    (`StaffEntriesView`), and takes its customer's free tier away or
    gives it back (`FreeTierActions`).
  - `admin/users` and `admin/users/[userId]` read accounts through the
    server's `GET /staff/users` and `/staff/users/<id>`
    (`#staff/users.ts`). On an account, `UserActions`
    (`components/staff/user-actions.tsx`) bans it for a day, a week, 30
    days or until lifted, lifts a ban, and acts as it for an hour, each
    after a confirmation that asks why, through
    `POST /staff/users/<id>/ban`, `unban` and `impersonate`; it offers
    only what applies (never a ban of one's own account, never acting as
    staff or a banned account), and the server refuses the rest
    (`OwnAccount`, `StaffAccount`, `AccountBanned`, `AccountNotBanned`,
    `BanEnded`, `UserNotFound`). Better Auth's own admin routes answer
    404: go through the server's staff routes.
  - `admin/short-links` reads a link by its code (short links'
    `Oversight`) and turns it off or on; `admin/billing-accounts` lists
    the open credit problems and settles one by its key;
    `admin/contract-requests` lists the requests to cancel or withdraw
    not settled yet (billing's `OpenRequests`) and applies one that waits
    for staff to a paying workspace's contract, or closes it
    (`ContractRequestActions`); `admin/audit` is the staff's audit log
    (`StaffEntries`); `admin/rate-limits` shows the public API's limits
    (`GET /staff/rate-limits`: the limit a minute, the rate card's
    without a payment method, and the busiest callers of the last ten
    minutes, those past it marked).
  - `admin/legal` is linked and served for staff who also hold the
    `legal` role (the legal model's `Standing`): its form
    (`LegalRequestForm`, `#staff/legal-request.ts`) sends nothing without
    the authority, the reference, the legal basis and what the request
    covers, records it (`AnswerRequest`), then opens the page at
    `?answer=<id>`, where `LegalAnswerView` shows what the `Answer` query
    hands over; the page says before anything is entered that each
    answer is recorded, as staff must be told (Code du travail, art.
    L1222-4): keep that notice.
  - `ImpersonationBanner`, in `AppShell`, shows while staff act as
    someone; its `StopImpersonating` ends it through
    `POST /staff/impersonation/stop`. The staff's audit log keeps bans
    and their lifting five years and the other actions a year, and the
    commands staff send while acting as someone too.
- The signed-in app has its own frame (DESIGN.md, "The frame"):
  `ShellFrame` leaves every page of the app (`isAppPath`: `/`, `/create`
  and a workspace's) to its layouts (`frameOf` answers `own`). `FrameView` (`components/shell/`) is the frame both
  draw: a sidebar on the page's background (in a `Sheet` on a
  phone; its links close it through `useCloseMenu`), the page in a white
  panel under a 48 px header (the breadcrumb, the page's `h1`, its
  actions; the panel scrolls, never the document, and each scrolling pane
  is `relative`, so `sr-only` text and hidden inputs scroll and clip with
  it. A scroller of its own that is not positioned, inside a pane (the
  tags field, the media picker, the assistant's preview) or beside them
  (the sidebar), keeps a checkbox's, a switch's and a select's input
  through their own boxes, but other absolutely positioned or `sr-only`
  content in it resolves against the pane, or the window, and neither
  scrolls nor clips with it: give that scroller `relative` when adding
  such content there), and a bottom bar
  across the window: the account menu at its start (`AccountMenuView`),
  Help (Docs at `PEAL_DOCS_URL`, Support at `PEAL_CONTACT_URL`
  when set, the shortcut sheet) and the agent's place (`AgentDock`) at
  its end. `(app)/[workspaceId]/layout.tsx`
  gives a workspace's pages `KnownWorkspaceShell` around `WorkspaceShell`,
  whose `SidebarView` holds, in its head, the workspace switcher, Search
  (the command menu) and New post, then the mode's pages, a section's
  pages under a way back, and Settings (but while its own pages show);
  the bottom bar holds, beside the account, `ModeSwitch`
  (the open mode, and Switch on hover, whose menu offers PealCreative
  and PealAPI);
  `(app)/(setup)/layout.tsx` gives the setup page `SetupFrame`
  (`components/setup/`): no sidebar and no bottom bar, the way back to
  the workspace `/` would open when the person has one, who is signed in
  and Sign out. Someone signed
  out or not a member gets the app's `PlainFrame`; a member who must
  first turn on two-step verification gets it too, with the notice and
  the security and access page's own controls to turn it on (`TwoStepTurnOnHere`, as
  the staff console does), since that page is a workspace's. Which workspace pages
  exist, their mode, their section and the permission each asks is one
  table, `#shell/navigation.ts` (`navigationOf`, tested): add a workspace
  page there, with its name in `WorkspaceShell.pages`; a page of a
  section goes in its group (`sectionLayout`: Settings' `personal`,
  `publishing`, `automations` and `administration`, named in
  `WorkspaceShell.sectionGroups`), which the sidebar labels. The frame's panel header holds the page's one
  `h1`, its name: a page draws no title or description of its own, puts
  its main actions in `PageActions` (small ghost buttons, icon first) and,
  where it opens one item, names it with `PageTitle`. Each page also
  exports `generateMetadata = workspacePageTitle("<page>")`
  (`#shell/page-title.ts`; the setup page's is `setupPageTitle`), its
  name from the sidebar's catalogue, which the layouts' templates follow
  with the workspace's name or "Peal" for the browser's tab
  (`components/shell/frame-view.tsx`). A list page puts its items in
  one bordered list with a line between them, never a card each.
- A new workspace opens on its second setup step,
  `/create/<id>/channels` (`(setup)/create/[workspaceId]/channels`,
  `setupChannelsPath`, `useSetupChannelsHref`), which `CreateWorkspaceForm`
  goes to once the workspace is made: the setup card (DESIGN.md, the
  frame's `setup`; `components/setup/setup-card.tsx`, its view
  `setup-card-view.tsx`, its rules `#home/setup.ts`, tested), for members
  with social-accounts:connect (anyone else goes to the workspace's
  home). The member ticks the platforms that sign in on their own page
  (`setupOptionsOf`, from the connect routes' listing: LinkedIn one row
  per way in, Instagram its first way, Mastodon with its server; no
  website, chat or app password, which New channel connects; none of
  `PEAL_SETUP_HIDDEN_PLATFORMS`, read per request), and a
  tab of the run's own (`openSignInTab`, opened from the click, as
  browsers open one only then, its `opener` cut while it is blank, as it
  goes to other sites' pages; one of that name it cannot cut off, left
  on another site, is closed and opened again blank, and only where that
  fails too does the step's own tab leave instead) runs their sign-ins one after the other
  while the step stays open in the first tab: the run lives in
  `localStorage` (`#channels/connect-run.ts`), which every tab reads and
  whose storage events keep the step current; `useRunStep` starts its
  next step in that tab (or in the step's own, where the browser refused
  the tab), and the callback page (`CompleteConnection`, which finds the
  workspace through the run, `runWorkspaceFor`, in a tab that remembers no
  connection) and the account picker record each outcome and start the
  next platform's sign-in, or close the tab on any refusal or at the end
  (`leaveSignInTab`, which opens the step there when the browser does
  not close it). A platform's page that strands its tab (Google's "Back to
  safety", Meta's errors, a login abandoned) never takes the step away
  (dogfooded on the sandbox). The step never leaves
  for a platform by itself, so Back never traps the member; Skip for
  now, Stop and the end lead to the workspace's home, which shows
  no setup card. Each platform's own page names the account it connects
  (Peal cannot see or choose it), which the card says. The cost line
  reads the billing model (`Prices`, `Billed`, `Standing`) for
  billing:read only, and every figure from the rate card; a refusal in
  the run shows on its platform's row. The server knows nothing of a
  run: each connection is checked as any other.
- The workspace's home builds each assistant's setup (`#home/agents.ts`,
  tested) from the MCP endpoint at the address the browser has Peal open
  at, after hydration: never a key. Brand marks come from simple-icons
  (`BrandMark`); LinkedIn, Slack and Google Business Profile, which are
  not in it, from the files their owners publish, in peal-ui's
  `src/brand-marks` (`linkedinBrand`, `slackBrand`,
  `googleBusinessProfileBrand`); OpenAI's assistant gets a plain tile. PealAPI's Platforms lists `platformRowsOf`
  (`#platforms/rows.ts`): this server's capabilities from the connect
  routes' listing beside the workspace's channels.
- The web app reports its errors to `POST /api/client-errors`:
  `src/instrumentation-client.ts` (uncaught errors, unhandled rejections),
  `app/[locale]/error.tsx` and `app/global-error.tsx` (the error pages, in
  the reader's language), and `src/instrumentation.ts` (`onRequestError`).
  Build reports with `reportOf` (`#errors/report.ts`), which cuts each field
  to the limits and keeps no query, id or address; browsers send
  them without cookies, each error once, ten a page at most. The release
  comes from `PEAL_RELEASE`, through the locale layout's `peal-release`
  meta tag.
- A workspace's pages are `/<id>/…` (`/fr/<id>/…`), beside the app's
  other pages at the root: the folder is `(app)/[workspaceId]`, and its
  segment is the workspace's id until the app reads which workspace a
  slug names (MIGRATION.md). The `(app)` layout gives `WorkspaceAddresses`
  no workspaces, so `useWorkspaceHref()(workspaceId, rest)` writes the
  id. Still write a workspace's address with `workspacePath(id, rest)` on
  the server and `useWorkspaceHref()` in components
  (`components/shell/workspace-addresses.tsx`), never by hand, so
  addresses move to the slug in one place. Next routes a static segment
  before the dynamic one, and no slug may be one:
  `reservedWorkspaceSlugs` (`#workspaces/workspace-slug.ts`) holds every
  first segment the app routes, which
  `test/shell/reserved-segments.test.ts` reads from `src/app`, so a new
  page at the root goes there too. Pages resolve the segment with
  `viewerOf`/`membershipOf` and call the models with the membership's
  `id`. A slug is `isWorkspaceSlug`'s (lower-case words, never
  `reservedWorkspaceSlugs` nor an id's shape), and the access model
  refuses one another workspace holds (`SlugTaken`). Renaming keeps it;
  owners and admins change it on the Workspace settings
  (`WorkspaceAddressRow`). A new workspace is made with
  `CreateWorkspaceForm` (`components/create-workspace-form.tsx`, the
  access model's `CreateWorkspace`, the same workspace and command ids
  on a retry), its name and its address offered and both the person's
  to replace: the address follows the name's words (`suggestedSlugOf`,
  `#workspaces/new-workspace.ts`) until the person writes one, and is
  checked against `isWorkspaceSlug` only, as nothing answers whether a
  slug is free before the workspace is made (`slugAvailabilityOf`).
  When the model answers `SlugTaken`, `createRefusalOf` (tested) has the
  offered address tried again once with a random tail, and one the
  person wrote said taken under the field. Error reports and the
  measurement's patterns write a workspace's segment `:id` (`pathOf`).
- `/`, for someone signed in, redirects to the workspace the session
  keeps active (`activeWorkspaceId`, from `currentUser()`) while the
  person is still its member; someone signed out is sent to sign in. A
  workspace becomes the active one when it is chosen: from the switcher
  or the command menu, and once created. `chooseWorkspace`
  (`#auth/choose-workspace.ts`) sets it through `setActiveWorkspace`
  (`#auth/active-workspace.ts`, `POST /api/oauth/workspace`, a plain
  request, never Better Auth's client, which during an authorization
  would resume it) while the link opens, waits for nothing, and only
  reports a failure; views take it as `onChooseWorkspace`. Every way in
  lands there: sign-in's default `next`, sign-up, a confirmed address,
  an accepted invitation, the OAuth pages. Someone with no active
  workspace gets the setup page there, `FirstWorkspace`
  (`components/first-workspace.tsx`) in `SetupColumn`: a workspace this
  browser has seen them in opens, when the access model still reads it
  to them; otherwise it shows `CreateWorkspaceForm`, the name offered
  after the first word of their name in their account's language
  (`AppPage.defaultName`: "Ada’s workspace", `adas-workspace`), and opens
  the workspace once made. An invitation opens from its email's link
  only. Staff acting as someone without one are told so
  (`AppPage.staffNoWorkspace`), as they may not create one. Another
  workspace is made at `create` (`createWorkspacePath`, the switcher's
  New workspace), the same page with the name empty, which opens it
  once made.
- Usage measurement (`#measurement/*`, `components/measurement/`, the
  `Measurement` catalogue): the `(app)` layout wraps every page of the app
  in `KeptMeasurement` only where `measurementOf` (`#measurement/settings.ts`,
  the web app's own `PEAL_POSTHOG_WEB`, `PEAL_POSTHOG_KEY`,
  `PEAL_POSTHOG_ENVIRONMENT` and `PEAL_POSTHOG_EXCLUDED_IDS`) answers:
  never for staff acting as someone, nor an excluded person.
  `modeOf` decides each page: `off` (outside the app, `isAppPath`, an excluded
  workspace, Do Not Track or Global Privacy Control), `anonymous` (page
  views in memory, nothing kept, no person, no workspace, no recording)
  or `identified` (once the person allowed it: their id, the workspace,
  local storage, a masked recording, `tracing_headers` naming the session
  to the API). The SDK starts once a page load, so one controller
  (`makeController`, `#measurement/controller.ts`) holds it, what was
  applied (`applyState`) and the state `before_send` reads, across
  remounts: leaving the app parks it (memory, no tracing header, no
  recording, its storage cleared), another person in the tab and every
  consent change give a new browser id (`reset(true)`), and a load that
  fails leaves the page unmeasured. Effects depend on primitives, so a
  `router.refresh()` never restarts a recording. A choice, a sign-out or a
  sign-in reaches the other tabs through a storage event (`#measurement/tabs.ts`,
  `peal.measurement-news`, removed as written), and a tab shown again
  reads the session (`GET /api/auth/get-session`) again: another person
  there forgets the session,
  a changed answer refreshes the page. `posthog-js` is pinned with its `@posthog/core`,
  `@posthog/browser-common` and `@posthog/types`, which the root
  `package.json`'s `overrides` pin to the versions it was released with:
  move all four together on every bump, in this package and in peal-ui,
  which pins the same `posthog-js` for the site (Dependabot's `posthog` group
  holds them). Only `measurement/sdk.ts` imports `posthog-js`
  (a test reads `src/`), behind a dynamic import; its logs never leave
  (`logs.beforeSend`). Every event goes through `sanitized`'s allowlist
  (ids, enums, numbers, booleans; a test refuses the server's
  `refusedKeyWords`). Recordings mask every text, input and attribute,
  keep an address of Peal's own as its pattern and any other as
  `elsewhere`, and block media; content drawn as a CSS background takes
  `data-replay-block`. Errors reach PostHog only through
  `reportBrowserError` (`onReported`). The relay is a route handler
  (`app/pulse/[...path]`, `#measurement/relay.ts`; `src/proxy.ts` lets
  `/pulse` through): only while `PEAL_POSTHOG_WEB` is on with the
  project token in `PEAL_POSTHOG_KEY`, only events and recordings by
  POST (`/e/` and `/s/`, and `/i/v0/e/` and `/i/v0/s/`, where the
  project's configuration sends the SDK: PostHog's cloud names
  `/i/v0/e/`) and `/array/<token>/config` by GET, whose answer it rewrites to
  name the SDK's own `/e/` and `/s/` (`withOwnEndpoints`): the cloud's
  `/i/v0/e/` is a path tracker blockers refuse, so such a browser would
  send its first page view and nothing after. It forwards the request's
  type alone and answers PostHog's status and type alone. Its site mode,
  under `/pulse/site` (`siteRelayPrefix`), is on apart from the app's,
  while `PEAL_POSTHOG_SITE` is on with the token: the edge sends it the
  site's, the docs' and the blog's events from their own host names, and
  it relays `/e/` by POST alone (their SDK loads no configuration), 256
  KiB at most, with the type, the `user-agent` and an `x-forwarded-for`
  set to the address the first header `AUTH_IP_HEADERS` names carries
  when it is an IP address (`visitorAddress`), as PostHog's cookieless
  count is worked out from both; never a cookie, `referer`, `origin` or
  a language. The app's mode never forwards those two; `skipTrailingSlashRedirect`
  is on for it, and the proxy redirects every other trailing slash
  itself. The app's HTTP client keeps the `fetch` it started with, so it never
  sees the SDK's `tracing_headers`: it names the session itself
  (`#measurement/session-header.ts`, set by `Measurement` from the
  controller) while identified. A recording's page addresses (rrweb's
  meta event) leave as patterns, as every event's do. Never set the
  PostHog project's authorized domains for replay: the relay sends no
  `Origin` or `Referer`, so PostHog would turn replay off, and the app
  records its signed-in pages alone anyway. The server keeps the
  person's choice on their account (`PUT /api/me/measurement`, read back
  with `GET /api/me`, standing 183 days, refused while staff act as the
  person): the `(app)` layout starts from it (`measurementOf`'s `choice`,
  `#auth/account-facts.ts`) and wraps the pages in `KeptMeasurement`,
  which gives `Measurement` the server as its `keep`; without one,
  `ConsentCard` and `ConsentSetting` render nothing. A Client Component
  takes the choice's schema from `#auth/measurement-choice.ts`, never
  from `account-facts.ts`, which reads `next/headers`.
- The app's registry is the library's (`RegistryProvider`, which keeps
  and disposes of it), read through `renderRegistry` (`#api/registry.ts`,
  tested), which `AppRegistryProvider` puts inside it: an atom a render
  reads, never read nor subscribed to before, is held until something
  subscribes to it, as that render's commit does, or `renderHoldMs` (ten
  seconds) when nothing does, and a refusal is let go as soon as it
  comes: Next's router renders the page it opens, its requests sent,
  before it commits it, and the registry's own task, which drops what
  nothing subscribes to, ran in between and cancelled each request,
  which the commit sent again. A node once subscribed to is never held:
  a read goes with its last reader, so a page opened again reads it
  afresh, which the pages count on: give the registry no idle time
  (`defaultIdleTTL`) and an atom no `timeToLive`, which would show a page
  opened again what it read before. After a change, refresh the reads
  through the keys its atoms name (`Reactivity.mutation`, each module's
  `…Changed` keys), never one a read of a deleted item takes: the page
  still reads it when the answer lands, and would be refused it. A link
  cannot carry the `peal-workspace` header: a file of a workspace (the
  analytics export) is fetched with the header and saved from an anchor
  put in the document (`downloadExport`, `#analytics/export-download.ts`).
- Anything that depends on the browser (its time zone, the current time,
  `localStorage`, a live read) renders after hydration (`useHydrated`,
  `useMounted`). What the server renders must not depend on a read only
  the browser makes, or React throws away the page's HTML (its hydration
  error): render the component that reads it only once hydrated, its
  loading state before (`ChannelsSettings`, `PlatformsScreen`), or read
  it and show its loading state until hydrated whatever it holds
  (`!mounted || …`, as `ComposerScreen` does). Tiptap editors set
  `immediatelyRender: false`. The header uses `currentUserOrNone()`, so
  pages stay up when the server is down.
- Settings pages follow DESIGN.md's "Settings": the layout puts each in
  peal-ui's `SettingsPage` column; a page is sections (`SettingsGroup`,
  `components/settings/settings-group.tsx`) of `SettingsCard`s of
  `SettingsRow`s from `peal-ui/components/settings`, a list's rows or a
  multi-field form (`SettingsCardBody`) in a card, what cannot be undone
  last under Danger zone. A setting saves as it changes: a
  `Switch` or a select at once, text through `InlineTextSetting` (saved
  on blur or Enter, Escape puts it back), each with a toast; only forms
  that create something or ask for a password keep a button.
- Members, invitations and roles are the access model's (`#workspaces/atoms.ts`:
  `rosterAtom`, `invite`, `cancelInvitation`, `changeRole`,
  `removeMember`), and the members page offers only the role changes the
  model accepts (`#settings/member-rules.ts`: the last owner, and owners
  making owners). A member shows by their user id, as the model knows no
  names. Sessions are Better Auth's (`#settings/sessions.ts`, each
  answer decoded with `authCall`, `#settings/auth-call.ts`).
  `/list-sessions` lists sessions, each with its token, only to a session
  signed in less than Better Auth's `freshAge` ago (a day), and answers an
  older one 403 `SESSION_NOT_FRESH`, which trying again never changes:
  `SessionsView` says so in one muted row with Sign in again, which
  signs this session out and opens `/login?next=` back to the page (any
  other failure keeps Try again). Revoking a session needs no fresh one,
  nor does `/revoke-other-sessions` (Better Auth's
  `sensitiveSessionMiddleware`, which keeps the calling session): the
  stale state's card offers the list's own Sign out everywhere else
  row under Sign in again (`RevokeOthersRow`,
  `components/account/revoke-others.tsx`, its steps in
  `#settings/revoke-others.ts`, tested), so a lost device is cut off
  without signing in first. It tells the other tabs nothing: their
  session, this one, stays.
  Sign-in opens `next` in the
  language the account keeps (`landingOf`), which account settings save
  with `updateUser`: a page of the app always, another unless its path
  names a language, which goes to the router without its prefix (the
  router adds one, so `/fr/fr/…` never). A provider's sign-in lands the
  same: it comes back to the sign-in page, marked (`signInReturn`), as
  only then is the account's language known, and the page, signed in and
  with no `?error=`, sends on to `landingAddressOf`, its language named.
  `next` is a page of the app or nothing (`nextPathOf`,
  `#auth/next-path.ts`, tested): never a path the server answers (`/api`,
  where a short link redirects anywhere, `/.well-known`), a route handler
  of the app (`/pulse`, `/emoji-data`), a path with a dot, a `%`, a
  backslash, `//` or a control character, after a language or not, in any
  case; nor a path naming more than one language (`/en/en/api/…`, which
  next-intl's redirects shorten to `/api/…`). A new route handler at the root joins its `notPages`.
- Client components call Better Auth through `authClient` (`#auth/client.ts`,
  without the organization plugin: workspaces are the access model's).
  During an OAuth authorization it sends the page's signed query with every
  POST, and Better Auth resumes the authorization after any call that sets
  the session cookie; calls that must not resume it, such as setting the
  active workspace, are plain requests (`setActiveWorkspace`). Better Auth
  error codes map to `Auth.errors` in the catalogues.
- The agent's chats and drafts are kept-alive atoms that last as long as
  the tab, so only a new page load drops them (with the rest of the atom
  registry and every module's state). Whenever the person in a tab
  changes, the next page loads anew (`loadAnew`, `useLoadAnew`:
  `#auth/use-load-anew.ts`, `window.location.assign`), never
  `router.push`, and the browser's other tabs of the app are told who is
  signed in now (`tellOtherTabs`, `#auth/session-news.ts`:
  `peal.session-news` in `localStorage`, written and removed at once, so
  only the other tabs hear it; `signedIn` names the person's id,
  `signedOut` nobody); this news is the app's own, measured or not,
  beside the measurement's (`peal.measurement-news`).
- A tab loads anew only when its person changes, never on the news
  alone: the composer and the article editor keep their text in React
  state, and a sign-in elsewhere by the same person (back after a session
  ended) must not lose it. Each tab knows whom its pages showed
  (`#auth/tab-person.ts`, named by `TabPerson` from the signed-in app's
  layout and the OAuth and device pages; none on a page nobody was signed
  in to). `OtherTabsSession` in `Providers` answers the news, and a page
  the back-forward cache restores (`pageshow`, which reads the session
  only then, and only for a tab that showed someone), with `tabAnswer`
  (`#auth/other-tabs.ts`): the same person, or a tab that showed nobody,
  stays as it is; signed out, the tab loads its own address again (the
  server sends it to sign in); someone else, it loads `/` anew, except on
  the pages that keep their place (`keepsItsPlace`: sign-in, sign-up, the
  OAuth pages and `/device`, whose authorization `/` would lose), which
  load their own address again. Before loading anew the tab is marked as
  leaving (`markLeaving`), and nothing is kept for the person it showed
  after that (`isLeaving`).
- Every way out of the app signs out through `useSignOut`
  (`#auth/use-sign-out.ts`, its steps in `#auth/sign-out.ts`): the account
  menu's and the setup page's Sign out, the Security page's Sign in
  again and closing the account. It ends the session with Better Auth,
  forgets the measured person and the support conversation, tells the
  other tabs, then loads the caller's page anew. A refused sign-out
  leaves the person where they are, with the caller's toast; closing the
  account leaves whatever Better Auth answers (`sessionGone`, the session
  went with the account). A toast the next page must show crosses the load
  in the tab's `sessionStorage` (`#auth/signed-out-notice.ts`), which
  `SignedOutNoticeToast` in `Providers` says once. Nothing else calls
  `authClient.signOut` or imports `forgetConversation`: the lint rules
  (`no-restricted-properties`, `no-restricted-imports` in
  `oxlint.config.ts`) allow them in `use-sign-out.ts` alone.
- A session that ends without Sign out (it expired, or was revoked
  from another device, by staff or by a password changed elsewhere)
  brings the tab to `/login` in place, with what it held: every sign-in
  therefore ends with a full load. The sign-in form, password or second
  step, loads the validated `next` anew (`landingAddressOf`,
  `#auth/next-path.ts`, where a provider's sign-in lands too, its
  language named) and tells the other tabs who signed in, as does a
  sign-up on a server that asks for no confirmation (`signedInAtSignUp`),
  which signs the browser in at once. A sign-in whose answer names nobody
  (a provider's, which leaves for the provider first and may be refused
  or left there, and comes back through the sign-in page,
  `from=provider`, which the server sends on; one during an OAuth
  authorization, which Better Auth's client follows by setting
  `location.href`) never tells the other tabs before anyone is signed in:
  it marks the tab (`expectSignIn`, `#auth/sign-in-arrival.ts`, in
  `sessionStorage`), and the next page rendered for a signed-in person
  takes the mark once (`TabPerson`) and tells them who. The confirmation page reads the session once the
  emailed link signed the new account in, and tells them who. Starting
  and stopping impersonation (`UserActions`, `StopImpersonating`) load
  the next page anew and tell the other tabs the person the session is
  now (the account, then the staff member, `impersonatedBy`). Accepting
  an invitation signs nobody in.
- What the browser keeps of a person's work in a workspace, the agent
  panel's tabs (`#agent/panel-store.ts`) and the analytics board
  (`#analytics/board-store.ts`), and the Studio's draft
  (`#studio/draft.ts`), is keyed by the person and the workspace
  (`#auth/person-storage.ts`, `peal.<kind>.<userId>.<workspaceId>`, the
  signed-in user's id from the workspace layout and the analytics page,
  each from the request's one reading of the session), so it lasts
  across a sign-out for its owner and nobody else signed in on the
  browser loads it. A component that keeps one takes the id as a
  required prop, so nothing is read or written for nobody. A key named
  by the workspace alone, as older pages kept it (`workspaceKeys`,
  `peal.analytics.board.<workspaceId>` for the board), is never read and
  is removed when found. Closing the account forgets all of the
  person's (`forgetPersonKeys`); a new kind joins `KeptKind` and
  `keptKinds`, so it is forgotten too. The workspaces the browser knows
  the person in (`#workspaces/known.ts`, `peal.workspaces.<userId>`) are
  kept per person too.
- Keep the OAuth pages' views (`WorkspacePickerView`) apart from their state,
  so tests render each state: peal-web has no DOM test environment. A view
  under test imports nothing from `#i18n/navigation.ts`, which needs Next to
  run: take links as props or children (`PostItemView`, the inbox's
  views).
- Show dates in the reader's time zone. next-intl's server provider hands the
  client the server's zone (UTC in the image): `ViewerTimeZone`
  (`components/viewer-time-zone.tsx`), in the locale layout, sets the
  browser's on the shared provider once the page has hydrated, so every
  page's dates follow it. `InTimeZone` (`components/notices/in-time-zone.tsx`)
  sets a given zone on part of a page. The calendar names the zone it
  reads in with `TimeZoneLine` (`components/lists/time-zone-line.tsx`,
  `Lists.timeZoneLine`, tested), rendered after hydration, beside its
  dates; Analytics shows no such line (the owner's call).
- The support chat (DESIGN.md, "Support chat"): where `PEAL_CRISP_WEBSITE_ID`
  names a Crisp website (`#shell/support-chat.ts`, read per request), the
  workspace layout puts `SupportLauncher` in the bottom bar, which makes
  peal-ui's `<peal-support>` (placement `menu`: nothing shows) with the
  person's email, name, id and workspace and the page's language, never
  while staff act as someone. The server signs no identity for it yet,
  so `emailSignature` is left out; the app never signs anything itself.
  The account menu's Support (`supportChat`) opens the chat through
  `openSupportChat` and shows the replies waiting
  (`listenToSupportUnread`). Every sign-out (`useSignOut`) calls
  `forgetConversation`, which resets Crisp's session where it is loaded
  and expires its cookie in every case (the next page may load before
  the reset is done), so the next person in the browser starts their
  own.
- The account menu at the bottom bar's start (`AccountMenuView`, the
  person's avatar with a dot while notices wait unread, and their count
  beside Notifications) asks the notifications model's `Unread` every 30
  seconds while the tab is visible and when it is shown again, once
  hydrated (`useUnreadNotices`, `useRefreshWhileVisible`), and announces arrivals
  in a status region. The frame has no bell and no language switcher:
  the language is chosen on the Preferences page. Polling works through any proxy and needs nothing
  shared between servers; keep it. Write notices from the model's `Kind`
  with `src/notices/notice-text.ts`, naming workspaces and social accounts
  from the person's own lists (`noticeNamesAtom`: the access model's
  `Workspaces` and each workspace's `Roster`) and a webhook endpoint by
  the host the notice carries, else its id: a notice holds ids, never a
  name or a handle.
- The composer's parts after the first (`FollowUpParts`) are a thread or
  a first comment, as publishing's `rulesFor` says: `usePartsOffered`
  takes them off a LinkedIn profile, which takes no comment, and
  `partsTaken` reads it, so a channel is named as taking a post alone
  there. The model has no read of which platforms this server sends
  parts to: where it sends none, scheduling refuses them. A part is
  counted by `partRulesFor` (a comment: text alone, its own limits), in
  the part's counters and in `partsFitOn`. The poll (`PostPoll`,
  `#posts/poll.ts`) goes with the first part, in the content only when
  there is one (`pollContentOf`); each channel whose platform would
  refuse it is named with why (`pollProblemsOn`, the model's rules), and
  the composer neither schedules nor publishes until it fits
  (`pollFitsOn`, folded into `partsFit`). `PollView` shows a poll in
  `PostDetail` and on both review screens, as an approval covers it.
- The composer is laid out as DESIGN.md's "The composer" says: the
  writing in the main column, its properties (peal-ui's `Property`,
  `PropertyLabel` and `PropertyValue`) in the side column, the actions
  in a bar held at the panel's foot. `ChannelsProperty`
  (`channel-picker.tsx`) opens `ChannelChoices`, the command menu's
  parts in `FilterMenuContent`: a search (`answersSearch`'s rule: every
  word in a name, the handle or the platform), All channels
  (`everyChannel`: never a channel off or to reconnect), the channel sets
  (`useChannelSets`, applied with `appliedSet`, a toast naming the
  channels no longer connected), the channels grouped by platform
  (`platformGroupsOf`, `#posts/channel-groups.ts`, tested), each
  platform's line ticking its channels that publish among those the
  search shows (`withGroup`, a dash through `groupChoiceOf`), and Save
  selection as a set (`SaveSelectionDialog`, for post:update).
  `WhenProperty` opens `SchedulePlacementFields` in a popover, and
  `PostTagsField`'s `property` draws the tags as one (`TagsPropertyView`).
  The text's toolbar is `MediaAttachments`' `toolbar` (the library's and
  upload's icon buttons, the uploader's file input with no drop zone,
  `compact="hidden"`, opened by its button or a paste), with the emoji,
  `AddToPost`, signatures and the assistant around them.
  `ChannelCustomizations` lists the channels chosen, once there is one,
  a line each (`ChannelEntry`), ordered by platform: what its platform
  would refuse (`useFitProblems`), else the required fields still empty
  (`missingRequired`, `#posts/option-rows.ts`, tested), else what it has
  of its own, and its counter (`countShort`). A row
  mounts its fields the first time it opens and keeps them, hidden, once
  closed, so an upload on its way outlives closing it. A row opens by
  itself when its channel joins those whose options need fixing (a
  refusal names it, `refusedChannelsOf`, or an option filled in is one
  the model would refuse), never again once the member closed it while it
  stays there; a TikTok channel's row starts open, so its creator's name
  and consent line (`TikTokChannelOptions`) show before Schedule.
  An open row is a property list (peal-ui's `PropertyRow`): the
  channel's own text (`ChannelTextField`, the post's until Write its
  own), its own media (`ChannelMediaField`) and its options, and, where several channels
  of the platform are chosen, gives them to the others (`copiedOptions`:
  never a lookup or a library file, which are the account's, and never
  TikTok's, `copiesOptions`). The poll and the parts are added from the
  text's toolbar (`AddToPost`) and show once they hold something.
- The composer's options come from `TargetOptionsPanel`
  (`components/posts/target-options-panel.tsx`, `bare` inside a channel's
  row: its fields as `PropertyRow`s through `FieldFrame`, each hint shown
  while its field has the focus), which renders the fields
  `#posts/target-options.ts` describes for each selected channel's platform
  (text, number, tags, choice, yes or no, toggle, and `lookup`, a choice
  among what a lookup answers for the account, shown `under` another once
  that one is chosen; `media`, a file of the library by its id, picked
  with `MediaPicker` among the `contentTypes` and size it takes;
  `initial`, `inverted` and `within` for TikTok's
  boxes), turns them into the model's target options with
  Schema, and shows each option violation under its field. `optionsOf`
  checks each field filled in against the model's rules alone and answers what
  is wrong (`OptionProblem`: too many tags or mentions for its `maximum`,
  a value the model would refuse), never "no options": the field shows it
  as typed, and the composer neither saves nor schedules until it is
  fixed, so no choice is dropped unseen. `channelOptionsOf` sends a
  channel's options only when the member chose one at least (a value its
  field does not start with): elsewhere a new draft takes the channel's
  defaults, and the composer then shows the options
  the saved draft holds, so its next save keeps them. On a TikTok
  channel, `TikTokChannelOptions` reads the creator through the server's
  `GET /api/v1/social-accounts/:id/tiktok-creator` (`tiktokCreator`,
  `#posts/lookups.ts`) and limits the fields by the creator
  (`#posts/tiktok-account.ts`): their
  nickname, their audiences, interactions they turned off (and set off),
  no Duet or Stitch on photo posts, "Only me" closed to branded content,
  the disclosure's label, and TikTok's consent line, as its content sharing
  guidelines require. A field shown once another holds anything (X's
  sharing with followers, once a community is written) has
  `shownWith: { filled: true }`. A field for some media only has
  `shownFor` (`video`, `photos`, or `reel`: one video alone), read from
  the attachments' kinds (`mediaKindsOf`, passed to `isShown`, `optionsOf`
  and `channelOptionsOf`; every field shows while one is being read): like
  one hidden by `shownWith`, it is not sent. The counter takes the
  channel's options (`fitOn`'s fourth argument), as a Mastodon content
  warning counts with the text, and so do `mediaFitOn`, `showsAltText`
  and `partsTaken`, which read the model's `rulesFor`: a `format`
  (Instagram's and Facebook's first field, a feed post when nothing is
  chosen) gives a story or a reel its own media rules, and a story no text
  (`textNotSent`, said under the counters). A feed post's own fields have
  `shownWith` on `format` (`feedPost`), so a story sends none. On a
  Bluesky channel, `BlueskyChannelOptions` closes each gate its account
  must be reconnected to set (`blueskyLimits`, `#posts/bluesky-account.ts`:
  the publishing model's `Lookup` restrictions, `blueskyReconnect`, else
  `gatesNeedingReconnect` of the account's scopes), with the line saying
  so; a gate the post holds stays, to be taken off. On a Pinterest
  channel, `PinterestChannelOptions` reads the account's boards, ten
  pages at most, and the chosen board's sections through the model's
  `Lookup` (`pinterestBoards` and `pinterestBoardSections` in
  `#posts/lookups.ts`, as `LookupChoices`): a field shows that its list
  is being read, or why it could not be with a way to ask again (a
  lookup the platform's adapter does not answer is `LookupFailed`
  `notSupported`, worded as this server not reading the list), and keeps
  a value the list lacks.
- Tags, signatures and channel sets each have a settings page (list,
  create, edit, delete: views in `components/<feature>/`, state in
  `*-settings.tsx`, atoms in `#<feature>/atoms.ts`, over publishing's
  `Shelf` and each item's card), read with post:read and changed with
  post:update. Their failures are explained from the one
  `SavedItems.errors` catalogue (`#settings/saved-item-error.ts`). Draw a
  tag with peal-ui's `Tag` and `TagDot`, never a colour value.
- Queues have a settings page too (`…/settings/queues`, views in
  `components/queues/queue-views.tsx`, state in `queues-settings.tsx`,
  atoms in `#queues/atoms.ts`), with each queue's next slots on its own
  clock. Saving a queue moves no post: a save that changed its times or
  zone (`timetableChanged`) offers, to members with post:schedule and
  while posts wait in it (`waitingIn`), `QueueReshuffle` (the model's
  `ReshuffleQueue`, after a confirmation that says posts moved by hand
  move too; its view `QueueReshuffleView`, words in `Queues.reshuffle`),
  which answers how many posts move and moves each just after. The composer's schedule section
  (`SchedulePlacementFields`) chooses a time or a queue (`QueueChoice`,
  its view `QueueChoiceView`, the default preselected), and puts the
  saved draft or the scheduled post on the queue's next slot
  (`SchedulePost` with `NextSlot`); the calendar marks queued posts and
  filters by queue, and `PostQueueLine` names a post's queue.
- Repeating posts have a settings page (`…/settings/recycling`, read with
  post:read, paused, resumed and stopped with post:schedule; `?rule=`
  marks the rule a `RecyclingEnded` notice opened it for), views in
  `components/recycling/recycling-views.tsx`, atoms in
  `#recycling/atoms.ts`, the form's request in `#recycling/rules.ts`.
  The rules that go on are listed, then those that ended (the `Shelf`'s,
  `rulesOnShelf`). `PostMaker` names, on a post a rule or a feed made,
  that rule or feed (the model's `Maker`), with a link to it.
  `PostRepeat`, on a post's page (scheduled in the composer, or out in
  `PostDetail`), shows the rule that repeats the post, or offers
  Repeat to a member with post:schedule; a new post repeats once it is
  scheduled, from its page. Refusals are explained from the
  `Recycling.errors` catalogue (`#recycling/rule-error.ts`).
- Follow-up rules have a settings page (`…/settings/follow-ups`, read
  with post:read, paused, resumed and stopped with post:schedule,
  approved with post:approve; `?rule=` marks the rule a post's page
  opened it for), views in `components/follow-ups/follow-up-views.tsx`,
  atoms in `#follow-ups/atoms.ts`, the form's request in
  `#follow-ups/rules.ts`. `PostFollowUp`, on a post's page, shows the
  post's rule or offers Follow up to a member with post:schedule while a
  channel of the post is on its way or live and not removed
  (`followUpOfferOn`); the form offers what the platforms of those
  channels carry (the model's `carries`), both while a channel's platform
  is not known. Each rule on the settings page says where it acts
  (`RuleReachView`, the model's `RuleReach`: each account, and whether
  its comment and its repost go out there, with why not), ended rules
  listed after the others (`rulesOnShelf`). Refusals are explained from the
  `FollowUps.errors` catalogue (`#follow-ups/follow-up-error.ts`).
- Comment rules have a settings page (`…/settings/comment-rules`, read
  with inbox:read, started, paused, resumed and stopped with
  inbox:reply), views in `components/comment-rules/`, atoms in
  `#comment-rules/atoms.ts` (the inbox model's `Automations`, running or
  paused, and each rule's `Matches`), the form's request in
  `#comment-rules/rules.ts`: a rule answers one whole channel, with its
  keywords and a public reply; the model has no private message in a
  rule.
- Feeds have a settings page (`…/settings/feeds`, read with post:read,
  added, paused, resumed and deleted with post:create, a queue's mode with
  post:schedule; `?feed=` marks the feed a `FeedStopped` notice opened it
  for), views in `components/feeds/feed-views.tsx`, state
  in `feeds-settings.tsx`, atoms in `#feeds/atoms.ts`. Preview reads an
  address once and shows what its newest items would make
  (`previewFeed`, the model's `PreviewFeed`, keeping nothing), and each
  feed's Items its newest items and what became of each (`feedItems`,
  the model's `FeedItems`).
  A template's placeholders are written in the catalogues escaped
  (`'{title}'`), as ICU reads braces. Refusals are explained from the
  `Feeds.errors` catalogue (`#feeds/feed-error.ts`).
- The composer and a post's page work on the publishing model through
  the screens' own shapes (`#posts/shapes.ts`: `Post`, `PostContent`,
  `SocialChannel`, `postOf`, and `contentOfPost`/`postContentOf`, which
  turn the composer's text, media, own texts, parts and poll into the
  model's `Content.parts` and back, alt texts with their files). Its
  requests are `usePostRequests` (`#posts/use-post-requests.ts`): a new
  post is written under an id the page makes once (`CreatePost`, each
  channel's target id `<postId>/<socialAccountId>`), then edited
  (`EditPost`), timed or moved with `SchedulePost` (a queue's next slot
  is `NextSlot` with the queue), each intent keeping its command id until
  it lands, and the post read back (`readPost`). A scheduled post is
  locked: editing it takes it back to a draft first (`requests.revise`,
  `RevisePost`, changes one in place where a screen needs it). A draft
  may go to no channel yet; Schedule needs one (`NoChannels`), as the
  model does (`NoSocialAccounts`). Failures are
  `ComposerFailure` (`#posts/composer-failure.ts`), worded by
  `ComposerErrors` from `#components/publishing/post-words.ts`, a file's
  violation naming the file (`useMediaViolationText`).
- The composer takes them through components of their own, each wired
  with a few lines: the channel sets in `ChannelChoices` (`appliedSet`,
  which leaves out and counts the channels disconnected since, read from
  the `Shelf` and each `SetCard`, `#channel-sets/atoms.ts`),
  `SignatureMenu` (`withSignature`), `DefaultSignatures` with
  `useDefaultSigning` (the save that creates a post asks the model to
  sign it, `CreatePost`'s `defaultSignatures`, which answers `signed`;
  the composer then shows the texts the model saved), `LinkWarnings` (`#posts/link-check.ts`,
  advice that blocks nothing: never flag a working link) and
  `PostTagsField`, which files the post under its tags once it is saved
  (`TagPost`, the model keeping a post's tags apart from what it says)
  and at once (`savedOn`) on a post scheduled or out, as `PostDetail`
  does. `ShortenLinks` (the post's `shortenLinks`, the workspace's
  default from `GET /api/v1/links/status` until the member chooses;
  nothing is saved before that answer) counts the links that go out
  shortened with the publishing model's own rule (`Rules/ShortLinks`),
  and a post's page shows `PostLinks` (the short links model's `List`
  of the post) to members with analytics:read. `PostOrigins` says how a
  post was written and scheduled (`createdVia`, `scheduledBy`,
  `scheduledVia`). What a channel takes (later parts, a live edit or
  removal) is the model's `Abilities` (`#posts/abilities.ts`), read by
  `usePartsOffered` and `LivePostActions`. Request changes sends its
  comment with `RejectPost`, which the post's `ApprovalHistory` keeps;
  the review section lists the post's threads from `ReviewThreads`.
- Name a channel with `#channels/channel-name.ts`, never `channel.handle`
  alone: `channelName` wherever one line names it (the workspace's name
  with the handle beside it, "Client A (@handle)"), `channelTitle` where
  the handle is written beside anyway (the channels page, the composer's
  picker). A picker (a select's option, a Filter menu's value and its
  chip, a box to tick) names a channel with `useChannelLabel`
  (`components/channels/channel-label.ts`): `channelName` and the
  platform, "Client A (@clienta) on Instagram", so two channels of one
  name read apart and a search finds them by platform; a Filter menu's
  value also takes the platform's mark (`PlatformMark`), as Analytics'
  widgets do. The comment rules' form offers only the channels that are
  on and connected, on a platform where the inbox model says rules
  answer (`ruleChannelsOf`); with none, it names each channel there
  that is off or must be connected again, with its fix on the Channels
  page (`heldChannelsOf`), else one line says where rules answer. The name is Peal's (`RenameAccount`)
  and never hides the handle. A channel's own text is
  still labelled with the handle alone. `ChannelPower` turns a channel off, after a
  confirmation, and back on: every string about a channel that is off
  says to turn it back on, on the Channels page, not to reconnect it.
- `DuplicatePost` (post:read and post:create, `#posts/duplicate.ts`) copies
  a post into a new draft with the model's `CopyPost`, files it under
  the post's tags (the copy takes none) and opens it: in the composer through
  `ComposerActions`' `extra`, on a post that went out through
  `PostDetail`'s `actions`, which `ComposerScreen` fills, as the view under
  test imports no navigation. The calendar's chips are links, with no menu.
- A schedule whose save created the post with default signatures that
  changed a text stops there (`pausesToCheck`,
  `#signatures/signing-pause.ts`): the composer shows the saved texts and
  `SignaturePause`, a status region, asks to check them and choose
  Schedule again, which asks for no signature. Never schedule text the
  counters did not count.
- The composer's comforts, each in a component of its own:
  `PublishNowButton` (`#posts/publish-now.ts`) schedules a draft, or
  moves a scheduled post, to the instant the person confirms, through the
  same path as Schedule (save, signature pause, failures); it is never
  offered where `willWait`, as an approval after the post's time
  publishes nothing, nor before the workspace's approval policy is
  known. The composer runs one action at a time (`#posts/one-at-a-time.ts`,
  refused synchronously): a dialog's confirm button stays clickable while
  it closes, and a second Publish now would otherwise create and
  schedule the post twice. While a scheduled post is due, for ten
  minutes after its time (`isDue`), `ComposerScreen` reads it again
  until it is publishing.
  `PlainTextEditor`'s `onPasteFiles` hands files pasted into a text to
  the `MediaUploader` of the post or of the part (`ref`, a
  `MediaUploaderHandle`), which refuses them while disabled. Files are
  taken only when the clipboard holds no text or HTML: a spreadsheet puts
  a picture beside its cells, which paste as text (`#posts/paste.ts`). `EmojiMenu` (peal-ui's
  `emoji-picker`, on frimousse) inserts at the caret of the editor that
  last had the focus while it is shown (`useEmojiTarget`: a closed
  channel row's text, kept mounted, is never the target) through
  Tiptap's commands. Its
  data is emojibase-data's, served by the app itself at
  `/emoji-data/<locale>/<file>` (a static route handler, prerendered at
  build): never point the picker at another host. Categories are named
  from the catalogues (`withCategoryGroups`). Every place that shows a post's text as text
  gives its element `dir="auto"`, and the editor `textDirection: "auto"`.
- `PostPreviews` is the composer's Preview: `PreviewToggle`, in the
  panel's header (`PageActions`, pressed while on), docks it in the side
  column in the properties' place, and it asks the model's check
  (`Validation`, as if it went out now) about the very `draft` a save
  sends, a second after the last change and only while it shows, the
  post can be written, goes to a channel and its options are taken; each
  channel's text and counts are read from that draft (`previewAnswerOf`,
  `#posts/post-preview.ts`: the model sends each part as written) and a
  channel the check refuses is marked. `previewed` lets the latest request win and `previewOf` dims the
  last answer from the moment the post changes; a failure offers "Try
  again", a `MissingPermission` hides the previews. It draws the text with
  `PreviewedText`, as the review page does, and repeats no violation: it
  marks the channel and points to its row under Each channel. Never imitate a platform's look.
- The posts list (`…/posts`, `PostList`, views in `post-list-views.tsx`)
  keeps its filters in the query string (`#posts/post-list-filter.ts`:
  `filtersOf`, `queryOf`, `withFilter`), so a link shows the same list,
  and asks the publishing model's `List` with them
  (`listInputOf`, `listPageAtom`); "Show more" passes the page's cursor
  with the same filters and sort, as the model requires. An outcome is a
  filter on finished posts only. Its tabs
  (`postViews`, `postViewPath`) are All, Drafts, Scheduled and Needs
  approval: drafts and approvals have no page of their own, G then D and
  G then A open the tabs (`goViewKeys`, `#shell/keys.ts`), and the old
  `…/drafts` and `…/approvals` redirect to them. Members with
  post:approve decide there, through the calls the post's review makes
  (`usePostDecisions`, which `PostDecisionsProvider` gives the list):
  a decision names the approval request and what was read, so a post
  changed since is refused (`ApprovalChanged`). The mutation atoms are
  not concurrent (a second call interrupts the first and may settle
  with its result), so every decision of the list, from a row or the
  choice, waits its turn (`oneAfterAnother`, `#review/decision-queue.ts`)
  and the list's buttons wait while one runs. Decisions show on a row
  that waits (`PostDecisionActions`, through `PostItemView`'s
  `trailing`: under the text on a phone, at the row's end from 640 px)
  and as actions of the choice in `PostSelectionBar` (Approve, V, which
  asks first; Request changes, R, with one comment in
  `RequestChangesDialog`), one toast saying how it went.
- The CSV import (`…/posts/import`, `PostImport`, views in
  `post-import-views.tsx`, states in `#posts/import-state.ts`) reads the
  file as text (`#posts/import-file.ts`, the model's bound, a leading BOM
  dropped) and sends it whole: the publishing model is the one reader of
  CSV, so the browser never parses it (`#posts/import-run.ts`). Choosing
  a file asks the model's dry run (`CheckImport`: each row checked as a
  save would and against the rows before it), under a key made for that
  check; Import is offered only once every row is valid, asks once,
  and sends `ImportPosts` under that key (kept for a retry and new for
  each check), then follows `ImportProgress` until every row has its
  outcome, one request at a time (`oneAtATime`). The model sends the
  rows in order as the member, each under a command id the key derives,
  so a file sent again makes no post twice. A row's refusals and a
  file's problem get their words from `#posts/import-refusal.ts`, a
  rejection matched exhaustively, so one `SendPost` adds needs words to
  compile; a check names every problem it found.
- A pending invitation's Copy link (`#settings/invitation-link.ts`)
  copies the emailed link, which only a session of the invited, verified
  address accepts (`POST /api/invitations/<id>/accept`): there is no
  open invitation link.
- The posts page has two layouts (`#posts/posts-layout.ts`, tested): the
  list and the calendar, `?layout=calendar` in the address. Display
  offers them first (`DisplayMenu`'s `layouts`, peal-ui's
  `DisplayLayouts`, through `usePostsLayouts`), in both layouts' toolbars;
  choosing one writes `layoutQuery`, which carries the channel, tag and
  queue filters both read (the list keeping the first of several) and
  leaves the rest. The calendar writes its own query behind its layout
  (`calendarLayoutQuery`). `PostsActions` are the page's actions in both.
  The calendar has no line in the sidebar: the command menu and G then C
  open it (`navigation.ts`'s `calendar`, its path the posts page's with
  the layout).
- The calendar asks the publishing model's `List` for its span (`from`,
  `before`, soonest first) and its filter (`listFilterOf`,
  `#posts/calendar-filter.ts`), page after page to the span's end
  (`spanAtom`); while a filter narrows it, the span's rows are
  read unfiltered too, for how many it hides and the slots a hidden post
  holds (`everyPlaced`). It filters through `CalendarToolbar`, the list
  toolbar of DESIGN.md (views as tabs, the way through time, the Filter
  menu, whose channels, tags and queues each keep several, and chips),
  and keeps its view, date and filters in the address
  (`#posts/calendar-query.ts`: `calendarStateOf`, `calendarQueryOf`, the
  defaults left out), so a link shows the same calendar; it links each day and
  each hour still to come to `…/posts/new?at=YYYY-MM-DDTHH:mm`
  (`#posts/start-time.ts`), which the composer reads on the viewer's clock
  and ignores when malformed or past.
- The calendar has a day, a week and a month view. The day view
  (`CalendarDayView`, links passed in, rows from `#posts/day-rows.ts`,
  tested) has a row per instant that holds a post or a queue's slot, each
  queue's slots read on its own clock with `instantOf`'s daylight saving
  policy over the queue's dates two before to two after, a slot held by
  a post of its queue (scheduled, waiting or going out, or any at a time
  past; a filtered one too: `slotHolders`) never shown free; on a day the clocks change, times
  carry their zone's name, and a free slot at the second of a repeated
  time has no new post link (`slotStartOf`), as the composer reads the
  earlier. A month cell's "more"
  opens its day. A tag's colour shows only in its dots (`ChipTags`), as a
  post's state is the one colour a chip carries (DESIGN.md).
- Times of day follow the browser's own preference (`#i18n/hour-cycle.ts`,
  in `localStorage`, chosen on the Preferences page): `ViewerHourCycle`, in the
  locale layout, gives every message's `{at, time, short}` the clock
  chosen, and code that formats a time itself adds `useTimeOptions()` to
  its options. The server renders the language's clock; the preference
  applies after hydration.
- The media library (`components/media/media-library.tsx`, the media
  model's `List`, by name and kind) narrows its pages with
  `LibraryToolbarView` (a search field, then the Filter menu with the
  kind, `#media/library-search.ts`: `queryOf`, and the atoms'
  `pageKeyOf`), asking once the person pauses (`useDebounced`,
  `searchDelayMs`): never a request per key. The search lives in the
  address (`librarySearchOf`, `libraryQueryStringOf`), written with
  `history.replaceState` as it changes and read when the page opens and
  on `popstate` only, never as it is written, which would race the keys.
  A file just declared is listed at once: the first page passes the last
  declaration's receipt as `atLeast`. A file's name is the member's
  text, rendered as text; one without a name is called by its kind
  (`useMediaName`). Thumbnails and the preview show the file at the
  address the model's `Download` signs for the member (`mediaAddress`).
  A thumbnail, a button of the card's own with an inset focus ring,
  opens `MediaPreviewDialog`: no taller than the window
  (`max-h-[90dvh]`), its title and close button fixed, the file and its
  text scrolling below them, the focus back on the thumbnail once
  closed; an image whole, a video muted with controls, a document as a
  link to a tab of its own, never embedded. The toolbar is a `search`
  landmark, `SearchStatus` (an `output` that stays mounted) says what a
  search found, and clearing a search focuses the field. With nothing to
  show, `LibraryEmptyView` is the empty state: no file yet, with Upload
  (`MediaUploaderHandle.choose` opens the uploader's picker), or, while a
  search narrows the library, none matching, the strip counting the
  whole library's first page as hidden, and Clear. A file is deleted
  only once nothing holds it (`Details.holders`).
- A channel's row holds `ChannelMediaField`, a channel's own media
  (`MediaAttachments` with a `label` of its own), started from the post's. `#posts/channel-media.ts`
  (tested) turns the texts and media by channel into overrides: a channel
  with media and no text of its own sends the post's text, and reads back
  as following it (`channelTextsOf`); with no text at all its media are
  not sent: the composer neither saves nor schedules, and
  `ComposerActions` says why beside its buttons (`blocked`). Counters and
  media checks read each channel's own (`attachedOn`). A scheduled or held
  post's page lists its channels in `PostChannels`
  (`components/posts/post-channels.tsx`, through the model's `DropTarget`,
  for those who may cancel it), every one removable but the last;
  `connectedTargets`, the list's channel names and the calendar's channel
  filter leave a dropped target out, and the composer is keyed by the
  count of them so it starts again after a removal.
- The composer's attachments come from `MediaPicker` (ready media of the
  workspace) or `MediaUploader` (`onUploaded` attaches ready uploads).
  `#posts/attachments.ts` keeps the list: order, alt text seeded from the
  library description, `maxMediaPerPost` at most. `#posts/media-fit.ts`
  checks it against the model's platform rules, so Schedule waits until
  nothing would be refused. Keep `MediaUploader` mounted while the post is
  editable and pass `disabled` while it is busy: unmounting it cancels the
  uploads in flight.
- The library and the picker mark `aiGenerated` files. Attaching one, to
  the post or a follow-up part, presets the AI label of each channel
  whose platform has one (`#posts/ai-labels.ts`, through `useAiLabels`):
  once a channel, only while the post can be written, never over a label
  the member changed, which they may turn off. A channel whose label is
  settled always sends its options (`channelOptionsOf`'s `settled`), so
  a label turned off is stored as off. `AiLabelsNotice` says where the
  label is on, where it is not, and when one outlived the media.
- An analytics widget keeps its own span of days in the board, chosen in
  its Filter (`widget-controls.tsx`). No other screen shows a span of
  days since the usage screens were left out of the port (#568); one
  that comes back follows DESIGN.md's `period-menu`, built again then,
  never a select of a screen's own.
- Charts use peal-ui's `chart` (recharts) and come with the same figures as
  a table, behind Chart and Table tabs; the chart itself is
  `aria-hidden`. An analytics widget is the exception: one chart, no
  tabs, its table `sr-only`. Write calendar days, such as a summary's, in UTC
  (`#analytics/report.ts` `dayDate`), and instants in the reader's zone.
- The analytics page is a board of widgets (DESIGN.md, "Analytics
  board"; `components/analytics/widgets/`): `AnalyticsBoard` lays them
  out, `WidgetCardView` draws one, `widget-bodies.tsx` holds what each
  kind shows (views that take links and excerpts as components, so
  tests render them), `widget-controls.tsx` the Filter, the menu and
  renaming, `add-widgets.tsx` the sheet. The kinds, their widths
  (starting and least), periods and channel filter, the board's
  changes, sizes (`sizeFor` snaps a resize to whole columns and rows)
  and each period's days are `#analytics/widgets.ts` (pure, tested): a
  new kind goes there, with its name and line in `Analytics.widgets`.
  The grid's rows are fixed (`--widget-row`), so every body fills its
  card: charts take `flex-1` and stretch, lists show as many rows as the
  widget's height allows (`room`). Resizing pulls any edge or corner (`pulls`:
  the signs of the sides it moves; pulled from the start or top, the
  card also moves by `--resize-x` and `--resize-y`, so its other side
  stays) with pointer capture: the card follows the pointer to the pixel through
  `--resize-width` and `--resize-height`, set once a frame outside
  React, then the size snaps (`sizeFor`, from the grid's computed
  columns and rows), committed in `flushSync` so every widget glides
  from its noted place (`glideFrom`, Web Animations; none under reduced
  motion); the end and bottom pills alone take the arrow keys, the others staying out of the tab order.
  Moving is `@dnd-kit/react`'s sortable (`SortableWidget`, its handle
  `handleRef`), which animates the others aside and takes the keyboard;
  the board takes the order on drop (`isSortable`, `index`). `@dnd-kit/dom`'s
  `Feedback` (`boardPlugins`) sets the drop's curve, the one `glide`
  and `settle` share (`motion`); dnd-kit hides the placeholder it leaves,
  so its slot is drawn by the placeholder's `::after`
  (`data-[dnd-placeholder]:after:visible`), a skeleton with peal-ui's
  `bg-shimmer`. It ignores untrusted pointer
  events: check a move in a browser with its keyboard (Space, arrows). The board is
  the person's, kept for them and the workspace in `localStorage`
  (`#analytics/board-store.ts`, `peal.analytics-board.<user>.<workspace>`
  through `#auth/person-storage.ts`, the user's id from the analytics
  page; decoded with Schema, the default board when nothing is kept or
  it does not read), the same in every tab through the storage event.
  Nothing is written until the person changes it; Reset layout
  writes the default board under their key alone. A widget reads the
  analytics model for its own range (reads of one range are shared), and
  one channel's series beside it when it shows one channel
  (`channelFigures`). Best times (`best-times-view.tsx`) takes one
  channel, over 30, 90 or 180 days, with the best hours, a weekday by
  hour grid (`aria-hidden`; three best hours and no footnote one row
  high, `compact`) and the same figures as a table (`BestTimesTable`,
  `sr-only` in the widget), in words
  that say it is the channel's past, never a prediction, and that
  nothing is ranked under the floor (`Analytics.bestTimes`).
- A post's counts (`PostMetrics`) show on its page in `PostDetail`, after
  its channels, to members with analytics:read once it is live on a
  channel: the composer never shows them, as a post it opens has gone
  live nowhere. Each channel the post went out on is a row, named as its
  card is (`channelNamed`), whose state is `countsStateOf`
  (`#analytics/post-counts.ts`, tested, from the model's
  `PostSnapshots`): its counts and when they were read, or why there are
  none. It promises no time: a channel analytics follows, or may still
  follow (`followedWithin` of going live), says its counts show once
  read, or that a channel turned off or to reconnect is not read; a post
  removed from its platform, and a story, are never read. Why reads
  ended comes from what the page holds (the window, `removedAt`, a
  channel gone). The readings chart draws its lines in colours of 3:1
  or more, three of them dashed (`readingLines`), never lavender or
  yellow, and marks days, or hours with the day where it changes, on its
  time axis (`readingTicksOf`). It names the platforms this server
  counts from the analytics model's `CountedPlatforms` (X only where its
  reads are on), never from a list of the web app's own; until that
  answer comes, it names as uncounted only the platforms Peal has no
  reader for.
- The composer's parts are `FollowUpParts` (`components/posts/
  follow-up-parts.tsx`, state in `#posts/parts.ts`): each part its own
  text, media and wait, checked against each selected channel as a post
  of its platform, and refused in words on a platform that takes a post
  alone. A part's text of its own on a channel (`overrides`, which the
  API and other clients set) is shown, counted for that channel
  (`partTextOn`) and editable, or dropped for the text for all channels:
  the composer never sends a text it does not show.
- The inbox is a split view (DESIGN.md, "Split view"): `navigation.ts`
  marks the page `split`, so `FrameView` leaves its header and footer to
  `SplitView`, which the inbox's layout draws (`InboxSplit`: the list, and
  the page under it beside it, an item open once the address goes past
  `/inbox`). `InboxList` (`inbox-list.tsx`) holds its tabs (Comments;
  Reviews while the workspace has a location connected, its locations
  read from the latest reviews; Messages for `messages:read`), the
  comments' Filter in the header (`PageActions`: Status, waiting for an
  answer, and Channel) with its chips, and the rows (`inbox-rows.tsx`:
  links passed in, the open one `aria-current`). The inbox model filters
  the lists (`Threads`, `Conversations`). What it shows is in the
  address (`#inbox/inbox-query.ts`: `?view=`, `?status=waiting`,
  `?channel=`), which each row's link carries. An item's page reads its
  thread or conversation by id and draws `SplitDetail`
  (its name in an `h2`, the way back on a phone, to the list with the
  page's query: `inboxStateOfParams` reads its `searchParams`); `/inbox`
  itself is the empty detail. Whose messages Peal reads is chosen at
  `…/settings/messages` (`messages:manage`), not in the inbox. The
  model's atoms are `#inbox/inbox.ts`; what the inbox can do for a social
  account now (reply, hide, delete, a private reply, messages), each
  `available`, `reconnect` or `unsupported`, is its `Abilities`
  (`abilitiesAtom`), which the screens read before offering anything.
- The inbox's reviews (`review-screen.tsx`, views in
  `review-views.tsx`, atoms in `#inbox/review-atoms.ts`, the model's
  `Reviews`) list a location at `…/inbox/reviews/[threadId]`: stars,
  text as text, the reviewer's display name or "anonymous", a photo count
  (never a photo), the location's reply with Google's moderation; a reply
  counted in UTF-8 bytes (Google's 4,096), withdrawing the location's
  reply in person (`WithdrawReviewReply`, confirmed in a dialog) and
  "needs no answer" (`ArchiveReview`, `OpenReview`) where the account's
  abilities say `available`. It reads as DESIGN.md's `split-thread`,
  like a post's comments: `ReviewSummaryView` on top, each `ReviewView`
  flat (avatar, a muted line with stars, date and state, `xs` ghost
  actions with Reply first, the location's reply and Peal's behind a 2 px
  line), and one `ReviewReplyBoxView` sticky at the pane's foot, naming
  the reviewer Reply chose (the oldest still waiting until then), under
  a command id kept until the reply is made and new for another text or
  review. Whom it answers is `#inbox/review-target.ts`, and what the
  member chose `#inbox/composer-choice.ts`, as for comments: the first
  keystroke pins the draft to its review, so a refresh that answers that
  review elsewhere never moves the text to another reviewer, and sending
  or emptying the draft lets go, so the box moves on to the next review
  waiting. A failure shows only under the review it was sent to.
- The inbox's direct messages (`message-screen.tsx`, views in
  `message-views.tsx`, atoms in `#inbox/inbox.ts`), for members with
  `messages:read`, open one at `…/inbox/messages/[conversationId]` (a
  page at a time, `?cursor=` for older ones, its links keeping the list's
  query through `withInboxQuery`; as a `split-thread`:
  `ConversationSummaryView`, the messages flat and oldest first, those
  sent from Peal behind a 2 px line, and one `MessageBoxView` sticky at
  the pane's foot with `ReplyWindowView` above it; the box, "mark read"
  and confirming an unconfirmed message take `messages:send`): text as
  text, never markup, a file count (never a file), the box only where
  the account's abilities say messages are `available` and the reply
  window is open, under a command id kept until the message is made;
  where the window has an end (Messenger's and Instagram's 24 hours)
  `ReplyWindowView` says until when, or why the box is gone. Reading a
  conversation never marks it read. The settings (`message-settings.tsx`,
  at `…/settings/messages`) show to `messages:manage`: each Mastodon,
  Bluesky, Facebook Page and Instagram channel's switch (a Meta one says
  who may write before Meta's App Review, an Instagram one the Connected
  tools setting; one refused `reconnect` says it must allow its messages
  first; one whose messages Peal reads none of, `unsupported`, an
  Instagram account through a business portfolio among them, says so in
  place of its switch, which stays only to turn off messages read
  before; turning messages off deletes what Peal kept of them and asks
  first), and the applications let read the messages, by client id.
- The inbox (`components/inbox/`) lists threads with counts and never a
  comment's text (`ThreadRowView`), and shows one whole (`ThreadScreen`):
  views in `inbox-views.tsx` take links as props, so tests render each
  state. Its one composer answers the comment Reply chose, else the
  oldest still waiting (`#inbox/comment-target.ts`); the first keystroke
  pins the draft to its comment (`#inbox/composer-choice.ts`), so a
  refresh that answers or deletes it never moves the text to another
  author, and sending or emptying the draft lets go, so the box moves on
  to the next comment waiting. Render a comment as plain
  text, never as markup. Offer reply and moderation (hide, show again,
  delete: `ModerateComment`, from the comment's `Handling`) only where
  the account's abilities say `available`, show a reply's journal
  status, and for an `unconfirmed` one only the two answers a person
  gives after checking the platform: never a resend.
- A comment's private reply (`PrivateReplyPart` in `thread-screen.tsx`,
  `PrivateReplyView` and `PrivateReplyFormView` in `inbox-views.tsx`):
  its state shows to who may read messages (`messages:read`, the model's
  `PrivateReplies`); "Reply privately" opens a dialog only for
  `messages:send`, while the account's abilities say a private reply is
  `available`, the comment is shown and the platform still takes one, and
  none holds the comment (a failed one lets another through). The
  dialog counts the text as Meta does (`privateReplyFit`: Instagram's
  bytes, Messenger's characters), sends under one command id for the
  text, kept until the reply is made, says one message within seven days
  and that the person answers first, and that saying the message is
  automatic is the member's to write: Peal appends nothing. An
  `unconfirmed` one offers the two answers after checking the
  conversation, never a resend; `reconnect` links to the inbox's message
  settings.
- The agent (`#agent/*`, `components/agent/`, the `Agent` catalogue;
  DESIGN.md, "The agent") is the agent model's `MemberApi` (`agent`, the
  web app's alone): the person's conversations (`History`, keyed by
  their desk, `<workspaceId>/<userId>`), one conversation (`Details`: the
  person's messages and each change asked for) and the commands
  (`#agent/atoms.ts`). Writing is asynchronous: `SendMessage` answers at
  once (after `StartConversation` for a new one, both under command ids
  made from the message's UUIDv7, `#agent/ids.ts`, so a lost answer
  sent again writes once: `#agent/drafts.ts`), and the agent writes
  later. Its answers are its session's transcript, which the server
  reads beside the model at
  `GET /api/agent/conversations/<id>/transcript`: the one place it is
  read is `#agent/transcript.ts`, decoded with Schema. The server
  answers each message with a `seq` and pages with `next`, which that
  reader does not take yet (MIGRATION.md). `timelineOf`
  (`#agent/timeline.ts`, pure and tested) puts both in order, says
  whether the agent works, and where each change stands; the
  conversation is read again every 2.5 seconds while it works
  (`useAgentChat`). The drafts are kept while the tab
  lives, so the page and the panel show the same one. The agent's answer
  is the markdown `#agent/markdown.ts` reads (paragraphs, lists, bold,
  italics, inline code, links to this origin's paths only: an address
  out of Peal, or a path a browser could read as one, keeps its words,
  as text a tool answered could have the model write a link that
  carries what it read), rendered as elements by `AgentMarkdown`, never
  as HTML. A change (`ApprovalCardView`) shows what the server presented
  (its summary, its time) and is approved by the digest of what was
  shown (`ApproveChange`), declined with `RejectChange`; one not shown
  yet has nothing to approve. The panel's tabs and the chat shown are
  the browser's (`#agent/panel-state.ts`, in `localStorage` per person
  and workspace through `makePanelStore`), around every page of the
  workspace (`AgentPanelProvider` and `AgentDock` in `WorkspaceShell`).
  Refusals are worded from the `Refusals` catalogue (`RefusalLine`,
  `useRefusalText`), never the server's English.
- Skills (`#agent/skills.ts`: the person's `PersonalSkills` and the
  workspace's `WorkspaceSkills`, read live, `usableSkillsOf` joining
  them, the `agent-skills:<workspace>` reactivity key; `AgentSkills`
  catalogue) are the person's and the workspace's instructions a message
  picks (`skillIds`, three at most). The composer picks them under +
  > Skill and with "/", ui-sdk's `TriggerMenu` on the field
  > (`textFieldAdapter`), whose list and closing are
  > `slashSkillsOf` (`#agent/skill-picker.ts`, tested): `ComposerView`
  > sends nothing on a key the open menu took (`defaultPrevented`,
  > `isMenuOpen`), and Escape is the menu's own. The menu's state lives
  > in `SlashSkillMenu` alone: a state change of the component that draws
  > the field, set from ui-sdk's input listener, renders before React
  > reads the field and puts the text back without the "/". Picked skills
  > are the draft's (back on a refusal), shown as chips; a message of
  > skills alone sends their names as its text (`sentTextOf`). A skill's
  > id is its author's, made once per form. Saving changes its name and
  > instructions (`EditSkill`), then shares it or takes it back
  > (`ShareSkill`, `UnshareSkill`) where its scope changed (`saveSkill`).
  > The settings page (`components/agent/skills-settings.tsx`, views in
  > `skill-views.tsx`) explains refusals through `skillProblemOf`
  > (`#agent/skill-refusal.ts`, by the model's tags), never the server's
  > English; Use in chat opens `…/agent?skill=<id>`, which the agent
  > page picks once and drops from the address.
- `AssistantMenu` (`components/assistant/assistant-menu.tsx`, which the
  composer renders) works on the text for all channels. Render it only
  for members with `assistant:use`. A suggestion is no command of the
  assistant model: it is the server's `POST /api/assistant/suggestions`
  (`#assistant/suggestions.ts`), with a request id of its own, the same
  one when the person tries again, and the task peal-ai takes
  (`taskOf`: a platform becomes publishing's text limits for it). Whether
  a model answers, and the day's or the month's requests left, are the
  server's to say request by request: its refusal (`AssistantFailure`,
  the assistant model's rejections) is worded by `AssistantPreview`. Show
  each suggestion in a preview the person accepts or discards: never
  apply one unasked.
- Owners and admins read the `Providers` view, so their menu says when
  the workspace's own text provider writes. The assistant settings page
  (`AiSettings`, `components/assistant/ai-settings.tsx`, for
  assistant:configure) reads the assistant model's `Providers` view,
  live, and is two sections.
  AI providers: a row per connected provider (`ConnectionRowView`: its
  mark, its name, the host when it is not the provider's own address,
  Key saved) whose Edit opens its form in a dialog
  (`ConnectionFormView`: the key, the address under Advanced, typed
  up front for Another provider, `openai-compatible`; Remove
  after a confirmation), and Connect a provider at the section
  header's end (`ConnectDialogView`), the same form with the picker of
  the providers not connected yet (`connectable`). The key never reaches
  the model: a key typed is sealed by the server first
  (`POST /api/assistant/provider-keys`, `#assistant/provider-key.ts`),
  whose generation `ConnectProvider` then names; without one the saved
  key stays, for the same address only. The address is checked with the
  model's own `addressOf` before anything is sent
  (`connectionRequestOf`). Models: a row per use (`ModelRowView`: its
  icon, what it is for, the provider select of the connected providers
  that offer it (`providerChoicesFor`) with "This server's model" for
  text and images (`serverModelFor`), or "Off", then the model, the
  catalogue's suggestions and Another model…, a field saved on blur
  or Enter), each applied at once (`ChooseModel`, `ClearModel`) with a
  toast; a provider without suggestions waits for the model typed
  (`startingModelOf`). Slide videos' row (`composition`) is the provider
  select alone (`takesModel` false). Shotstack's form shows no address
  field: under Advanced an environment select, production or its
  sandbox (`sandboxAddressOf`, the model's second fixed address), and its
  row says when it is in the sandbox (`isSandboxAddress`). The
  catalogue's order, names and suggested models are
  `#assistant/provider-catalogue.ts`, over the model's
  `Provider/Catalogue` (what each provider offers, its address), so a new
  provider is added to the model's catalogue first. Refusals read
  `connectionErrorKey` and `modelErrorKey`. A provider's mark comes from
  simple-icons when it has one, its initial otherwise. There is no
  provider test.
- The assistant's first item, "Write a post…" (`AssistantWriteForm`),
  takes a subject, a tone and, among the post's platforms with a short
  limit (`writablePlatforms`), one to fit: offered with or without text,
  its suggestion shows in the same preview.
- Making media with the assistant, in the media library (`MakingBar`,
  `components/media/media-making.tsx`, for members with assistant:use
  and media:upload; transcribing with media:read, on a ready audio or
  video file's card, `CardTranscribe`): `GenerateImage`,
  `GenerateVoiceover` and `TranscribeMedia` call the server's
  `POST /api/assistant/images`, `/voice-overs` and `/transcriptions`
  (`#assistant/making.ts`, each under a request id of its own: the same
  id again is `RequestExists`, never made twice), which count the
  request, ask the server's image model or the workspace's own provider,
  and keep the file in the library marked as made by AI; their refusals
  read `Assistant.making.errors` (`makingErrorKey`). `GenerateVideo` and
  `GenerateSlideshow` send the assistant model's `RequestGeneration`
  (`#assistant/generations.ts`, a generation id per ask, kept for a
  lost answer), answer at once, and `GenerationJobs` follows each job
  this tab asked for through `Progress`, live, and toasts how it ended, a
  failure with its reason (`Assistant.videos.reasons`,
  `Assistant.slideshows.reasons`). The model lists no workspace's
  generations, so another tab's are not shown on their way. Whether a
  use is available, and the requests left, are the server's to say when
  asked: the dialogs never block before. A transcript shows with Copy
  and, with media:upload, Use as description (media's `DescribeAsset`).
- The Studio's Editor (`…/editor`, DESIGN.md "The editor",
  `components/studio/`, `src/studio/`) runs Shotstack's Studio SDK
  (`@shotstack/shotstack-studio`, pinned, PolyForm Shield: README,
  "Licensing") with its own interface: `studio-engine.ts` loads its
  `Edit`, `Canvas`, `UIController`, `Timeline` and `Controls` in the
  browser only (a dynamic import), never its `VideoExporter` (a render is
  always the workspace's Shotstack account) nor its `./internal` entry.
  Peal restyles it in `studio.css` alone (colours, type, radius, and
  hiding what the server does not render) and builds no control of its
  own over it, so leaving Shotstack removes one folder. Its buttons
  beside the preview are `studio-tools.ts` (text; shapes, which are SVG
  clips, as the SDK's toolbar edits those and not Shotstack's shape
  asset; captions, which the SDK links to a sound or a film by itself).
  The SDK listens to the whole page's keys: `isNotForSdk` takes back
  those of fields, open dialogs and menus, and buttons. The SDK's
  Generate button asks `useStudioGenerator`, which makes the file with
  the server's image model or the workspace's own providers into the
  library (the routes above, a video through `RequestGeneration`) and
  waits for it to be ready (`readyFile`, `generatedFile`,
  `#studio/library-files.ts`); Export sends the whole edit as a
  slideshow's `Edit` plan (`useStudioExport`), which the assistant model
  checks (`Generation/Edit.ts`: every file a `peal:media/` one, the
  output, the size, the length) before the workspace's Shotstack
  account renders it; the export sends what
  was made by its file alone (`renderedOf`) and refuses a clip not made
  yet (`waitsToBeGenerated`), as Shotstack would generate a prompt
  again, on the workspace's credits. It opens over the whole window
  (`useFullWindow`, which `FrameView` answers by hiding the sidebar and
  the bottom bar, never remounting the page). The document is
  Shotstack's Edit (`#studio/edit-document.ts`, tested), library files
  named `peal:media/<id>` wherever it is kept or sent, swapped for their
  hour-long addresses only in the preview (`previewOf`, `storedOf`, which
  also writes the SDK's size as the server's aspect and resolution); the
  draft lives in `localStorage` (`#studio/draft.ts`). The SDK loads an
  edit only with a clip on every track, so a new one starts with a text.
  The SDK fetches fonts, WebAssembly and emoji: the committed patch (the
  root `patches/`, made by `scripts/relay-studio-assets.ts`, which a
  version bump runs again inside `bun patch`) points them at
  `/studio-assets/<host>/…`, a route handler that fetches a fixed list
  of paths (`#studio/asset-relay.ts`, tested), so no visitor's address
  reaches those hosts; the bucket's CORS rule takes the canvas's GETs.
- There is no upgrade dialog or plan gate yet: they wait for the billing
  model to say, per refusal, the limit and what the pool holds, and a
  workspace's over-plan or grace standing (MIGRATION.md). A plan's
  refusal is worded where it surfaces (`PlanLimitReached` from the
  `Refusals` and composer catalogues, Better Auth's
  `MEMBER_LIMIT_REACHED` from `Auth.errors`).
- Dialogs fit the window (`DialogContent`: at most the viewport's height,
  scrolling): check a new one at 320 and 375 px wide, in English and
  French.
- The billing page (`BillingScreen`, `components/billing/billing-screen.tsx`,
  reads in `#billing/payments.ts`) reads the billing model in the
  browser with the member's session. First whether this server bills
  (`Prices`: `Unmetered` says only that nothing is limited) and who pays
  for the workspace (`Billed`: a workspace another pays for reads only
  that, `BilledElsewhereView`, never the paying workspace's money).
  Otherwise `BillingStandingView` shows the plan and where it stands,
  with the billing portal for those who manage it (`POST
  /api/billing/portal`); adding a payment method, on the free tier only,
  behind the unticked order box, the order and checkout through
  `POST /api/billing/checkout` (`AlreadySubscribed` sends to the
  portal), back on the page; this month (`ThisMonthView`: accounts
  connected across the account's workspaces, account-days so far
  from `AccountDays`, the estimate by the rate card's `accountsCharge`,
  the next account's price); this month's meters; the rate card's
  ladder (`ladderOf`) with the day rule, `VatNote` and `CurrencyNote`;
  the spend caps (`SpendCapsView`, set with `setSpendCap` by members
  with billing:manage); X's rates from the rate card with the day they
  were read (`XRatesView`); and earlier months (`MonthsView`). Every
  price comes from the rate card, in US dollars, excluding tax with the
  amount with France's VAT beside it (`withDisplayVat`, `displayVatRate`,
  labelled as France's, with the line that the VAT paid depends on the
  country and that a business with a valid VAT number pays the price
  excluding it): the server knows no customer's own rate. Never type a
  price. It links the terms of service at `PEAL_TERMS_URL`.
- The sign-up and password reset pages read the Turnstile site key at
  request time (`captchaSiteKey()`, `#auth/captcha.ts`, the web app's own
  `TURNSTILE_SITE_KEY`); `useCaptcha` shows the widget only with one,
  sends its token as `x-captcha-response`, and resets it after every
  call, since a token works once.
- The sign-up and sign-in pages read who may sign up at request time
  (`signUpSettings()`, the web app's own `PEAL_SIGN_UP`, `open` when
  unset). By invitation, the sign-up page shows the form only to a
  visitor the invitation page sent (`?invitation=<id>`,
  `signUpFormShown`), whose form sends the id in `signUpInvitationHeader`
  (`peal-invitation`, `invitationOf`), `SignUpByInvitation` otherwise,
  and the sign-in page hides its link to sign up (`offersSignUp`). The
  server decides: its `SIGN_UP_BY_INVITATION` reads from `Auth.errors`.
  As the app reads its own environment, it cannot tell a server with no
  account yet, so the first account of a server by invitation is made
  another way (MIGRATION.md).
- The confirmation email's link opens `confirm-email?token=`
  (`verify-email` answers older links the same), which confirms nothing
  by itself: `ConfirmEmail` (`components/auth/confirm-email.tsx`) takes
  the token out of the address bar and posts it to
  `/api/auth/confirm-email` only when the person presses Confirm my
  address, then says what the server answered
  (`confirmationResultOf`, `#auth/email-confirmation.ts`, tested):
  signed in; from another browser, what confirming there does, after
  which the person chooses a password; an account in use, to sign in on
  this browser and open the link again, or This account isn't mine,
  which asks again before Delete it so I can sign up (`erase`), the one
  way a page deletes an account; deleted, so sign up again; not
  deletable, so ask the operator; already confirmed, so sign in or
  choose a new password; a link that no longer works, with the resend
  form. A reset of an account someone used before its address was
  confirmed (`usedBeforeConfirmation`) always warns, with the keys and
  invitations removed, zero included, and what to check: members,
  invitations, webhooks, keys, connected channels (`ResetPasswordForm`).
  The page sends no Referer and is never cached nor indexed
  (`next.config.ts`, `metadata.referrer`), and loads no measurement nor
  support chat (both live under `(app)`).
- The sign-in pages (sign-in, sign-up, forgot and reset password,
  confirm email) have a frame of their own (`frameOf` answers `signIn`:
  no header, no language switcher) and draw `AuthCard`, DESIGN.md's `sign-in` column. The sign-in
  and sign-up pages offer the ways in through `SignInChoices` (its view
  `SignInChoicesView`): the server's sign-in providers
  (`signUpSettings().providers`, from the web app's own
  `GOOGLE_SIGN_IN_CLIENT_ID`, `PEAL_OIDC_CLIENT_ID` and `PEAL_OIDC_NAME`)
  and Continue with email, which shows the page's form in their
  place; a server with no provider shows the form at once. The way this
  browser last signed in comes first, as the main action (`methodsOf`,
  `#auth/last-sign-in.ts`), read at request time from the cookie the
  server sets (`lastSignInCookie`, `peal.last-sign-in`,
  `#auth/last-sign-in-cookie.ts`); the sign-up
  page offers them only where its form shows, its providers' sign-in
  with `requestSignUp`, the page's locale and the invitation in
  `additionalData`; the sign-in page asks the same, without an
  invitation, where anyone may sign up (`signInReturn`), so an unknown
  address gets its account in one go, under its own terms line
  (`SignUpTerms`, `providerTerms`). Every address given is a path of this origin. The
  provider's callback comes back with `?error=<code>` and the mark
  `?from=provider` (`signInReturn`, `signUpReturn`, `cameFromProvider`),
  which `providerErrorKey` reads into `Auth.errors`: an application's
  authorization the server refused comes to the sign-in page unmarked, its
  OAuth codes reading as `AUTHORIZATION_FAILED`; marked, the same codes
  (`server_error`, `login_required`…) are the provider's and read as its
  failure, only where a provider is offered; anything else is a plain
  failure, and `error_description` is never shown. Google's mark is
  `GoogleMark`, from Google's assets. Where `GET /api/me` says
  `hasPassword: false`, the security and access page offers `SetPassword` (the reset
  link to the account's address) in place of the password form, and says
  two-step verification and closing need it first (`needsPassword`).
- Creating an account accepts the terms of service: the sign-up page
  says so under every way to sign up, and the sign-in page under its
  providers where they make accounts (`SignUpTerms`), linking
  `PEAL_TERMS_URL` and, when set, `PEAL_PRIVACY_URL` and `PEAL_DPA_URL`
  (`#billing/terms.ts`, read at request time; `documentsOf` picks the
  sentence). Keep that line.
- The account page (`…/settings/account`): the export row downloads
  `GET /api/me/export` (`ExportDataRow`), offered to the person in their
  own session only, as the server refuses staff acting as them. Closing
  the account (`DeleteAccount`) asks for the account's email typed
  again, sends the access model's `CloseAccount`
  (`#account/closure.ts`), then reads its `Closure` view for a few
  seconds: a closing refused names the workspaces the person alone owns,
  linked to their members page; one under way signs out with the
  `accountDeleted` notice. It shows no legal hold yet (`legalHold` is
  null; there is no legal hold notice yet). Connected applications are
  listed from Better Auth (`/api/auth/oauth2/get-consents`) and revoked,
  after a confirmation, through `POST /api/me/applications/<id>/revoke`,
  which removes the consent with its tokens.
- The contract functions (`cancel`, `withdraw`, `contract-request`;
  `#contract/*`, `components/contract/`, the `Contract` catalogue) are
  pages for anyone, signed in or not, under the words the law gives
  them (Code de la consommation L215-1-1 and L221-21): keep those words.
  `GET /api/contract-functions` says whether this server sells
  contracts and gives the Turnstile key; a server that does not says
  so. Anyone's request goes through `POST /api/contract-requests` with
  the captcha, then the link emailed to its address
  (`contract-request?token=`) previews it and applies it to one of the
  address's contracts (`…/preview`, `…/confirm`, `…/status`); a member
  sent from the billing page (`?workspace=`) asks in their own session
  through the billing model (`CancelContract`, `WithdrawContract`, read
  back from `ContractRequests`). Staff acting as someone get the plain
  form: they end no contract in a member's name. A request id is drawn
  in the browser, so a lost answer sent again is the same request.
- `src/proxy.ts` forwards `/api/*` and `/.well-known/oauth-*` to
  `PEAL_API_URL`, read per request, and `/api/rpc/<api>` and
  `/api/staff/<model>/…` to the server's `/rpc/<api>` and
  `/staff/<model>/…` (`serverPathOf`). Keep it there, not in
  `next.config.ts`: Next resolves config rewrites at build time and
  writes the URL into the build. It answers 400 to a page path with an
  encoded slash or backslash, or a semicolon (`isRefusedPath`,
  `#api/path-spelling.ts`), and its matcher has an entry for them, as
  the one for pages leaves out paths with a dot (cloudflared drops what
  follows a `;` in a segment, so `..;` is a dot segment to it):
  cloudflared decodes such a path and resolves its dot segments before it
  picks the rule that says whether Access guards it, so
  `/en/admin/users/x%2F..%2Fy` was open to it and the staff console to
  Next.
- `next dev` serves its scripts only to `localhost`: open the app at
  `http://localhost:3001`; on `127.0.0.1` pages never hydrate.
- English is the default language and French the second. Write no user-facing
  string outside the message catalogues, notifications and emails included:
  store events, render them in the reader's language. Give each feature its
  own namespace (`ChannelsPage`, `Posts`, `Media`, `OAuth`…).
- `messages/en.json` is the reference: every other catalogue has exactly its
  keys, which a test and the types check. Use ICU arguments rather than
  building sentences in code.
- English has no prefix (`/`) and French is under `/fr`. Navigate with the
  helpers in `src/i18n/navigation.ts`, not `next/link`.
- A page's language: next-intl's proxy takes the address's, then its
  `NEXT_LOCALE` cookie's, then the browser's. On the signed-in app's
  pages (`isAppPath`) the account's language wins over both: the
  `(setup)` and `[workspaceId]` layouts, from the session they read
  anyway (`accountLanguageOf`), send a page shown in another to the same
  path and query in the account's (`toAccountLanguage`;
  `accountLanguageAddress`, `#i18n/account-language.ts`, tested), from
  the address the proxy hands every page (`x-peal-page`; layouts have no
  other). The browser can send that header too, where the proxy does not
  run: it is taken only when its language and first segment are the
  route's own params, so it lives in the layouts that receive them, not
  in `(app)`'s, which receives the language alone. English is sent to as
  `/en/…`, and the proxy sets the cookie to English there for every
  request, the router's included, so the address without a language does
  not open in the cookie's again. No new request to the server: the
  layout's own reading decides. Staff acting as someone, someone signed
  out, and every page outside the app (sign-in, review links, connect
  links, OAuth, the staff console) keep next-intl's order. So does a page
  of the app whose address `nextPathOf` refuses (a `%`, a raw `//` in its
  query, a character outside ASCII): it is never sent on, and keeps the
  address's language. The plain frame shows no language switcher to
  someone the account's language decides for.
- Folders in `peal-web` import each other through `#…` (package.json
  `imports`); `#messages/*` points at the catalogues.
- The hosted connect link page is `connect/link` (`components/connect-link/`,
  `#connect-link/hosted-api.ts`), which reads the token from the
  fragment and the link through the server's `GET
  /api/connect-links/hosted` (the workspace's name, the platforms
  waiting, how each signs in, or how the link ended); a secret platform
  signs in on the page (`POST /api/connect-links/secret`).
  `next.config.ts` gives it `Cache-Control: no-store`,
  `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`,
  beside the frame headers every page has; `ShellFrame` leaves the app's
  header out of it. A tab that started from a link marks itself in
  `sessionStorage` (`#connect-link/pending-link.ts`), so the platforms'
  one callback page, `connect/[platform]/callback`, finishes the link
  rather than a member's connection (`ConnectCallbackView`). Its strings
  are the `ConnectLink` catalogue; the member's flow is unchanged.
- Ads (`#ads/*`, `components/ads/`, the `Ads` catalogue; a boost is
  "boost" and "mise en avant"). The ads page (`AdsScreen`, ads:read)
  says only that ads are off when the server offers no network (every
  network of `Networks` in mode `off`); ads:manage connects and disconnects, and only
  ads:authorize (owners) sees `SpendingFormView`, which says what a
  ceiling allows before its button: keep that text. Each ad account
  shows its spend cap, the amount spent and when they were read;
  `AdSignInsView` lists the workspace's sign-ins (the `SignIns` view,
  newest first, a network turned off since left out), which cannot be
  removed, as the model has no command for it. Connecting goes through
  the server's sign-in routes (`/api/v1/ads/connect/<network>`,
  `#ads/sign-in.ts`): the tab keeps the sign-in's workspace in
  `sessionStorage` (`rememberAdSignIn`) for the callback page
  (`CompleteAdSignIn`, its view `AdSignInView`), which picks the
  accounts to connect. Connecting Google Ads opens a dialog first
  (`GoogleAdsDisclosureView` in `components/ads/ads-views.tsx`, which
  Google's policy for tools asks of a web app): what Peal reads, that it
  changes nothing though Google's consent screen names editing, how
  often, how to remove it, and a link to the docs. Show a campaign's
  `kind` where it has one.
- Ad amounts are whole minor units: read what a person types with
  `parseAmount` and write amounts with `useMoney` (`#ads/use-money.ts`)
  or `formatMoney` (`#ads/money.ts`), with the account's
  `minorUnitDigits`; never multiply or divide an amount. A boost comes
  without digits: take its account's, else `digitsOfCurrency`.
- `PostDetail` offers `BoostDialog` on a published Facebook or Instagram
  channel to members with ads:spend, on a server whose network takes
  boosts in `spend` mode. `checkBoost` (`#ads/boost-draft.ts`) makes the
  request: days are the ad account's calendar, `specialAdCategory` is
  sent only once declared, and an audience in the EU names who benefits
  and who pays. `BoostSummaryView` shows, before the one button, which
  names the amount and the end, what the boost would commit and the room
  it has, from the model's own rules (`planOf`) and the account's
  ceiling; the server decides again with the same rules. `requestBoost`
  sends `RequestBoost` under the boost id made when the dialog opened
  (`newBoostId`): never make one per click. Explain every refusal with
  `adsErrorOf` and `useAdsErrorLines`: a new refusal gets its words in
  `Ads.errors`.
- `PostDetail` offers Unpublish on a published channel to members with
  post:publish (`components/posts/live/`: `LivePostActions` reads each
  channel's change from the post (`changesOf`), `LivePostView` shows each state of
  `liveStateOf`, `#posts/live-post.ts`), behind a confirmation that
  names the channel and says it cannot be undone; `TargetView` shows
  when a channel was removed and strikes its address through, and the
  calendar dims a post removed from every channel it went out on
  (`isRemovedEverywhere`). Strings are in `Posts.Live`. Beside it,
  `LivePostEditView` offers Edit (`EditTarget`) on that part's text on
  the channel (`partTextOn`) with the channel's counter (`fitOn` and the
  target's options), and says when the channel was last edited; the
  model has no read of what a platform lets Peal change, so the change is
  asked and a refusal ends with the platform's code. `liveStateOf` is
  `editing` while an edit runs, so nothing else is offered then.
- `PostPaid` (ads:read) shows a post's boosts and `PaidSectionView`'s two
  columns, organic and paid: never add them up. Stop takes ads:spend or
  ads:manage (`controlsOf`) and asks first; pausing and resuming a boost
  are not offered. An `unconfirmed` boost says it may be spending.
- The consent page lets a person leave `workspace:ads` out as it does
  publishing (`mayLeaveAdsOut`, `consentAnswer` in
  `#auth/consent-scopes.ts`).
- Better Auth binds a client's tokens to the session's active workspace
  when the consent is posted, and choosing a workspace in any tab moves
  it: allowing first sets the workspace the consent page shows as active
  again (`setActiveWorkspace`), and fails without consenting when that
  is refused (`makeAnswerConsent`, `#auth/answer-consent.ts`).
- The webhooks settings (`components/webhooks/`, the webhooks model's
  Api, `webhooks:read` to read and `webhooks:manage` to change) offer an
  endpoint's social accounts as a picker (`#webhooks/endpoint-draft.ts`),
  a status and event filter on each log, a Failed tab across endpoints,
  each delivery named by its endpoint's host, "Send all failed again"
  naming how many and the hour's budget (`#webhooks/failed-again.ts`),
  and a test event type (a sample). Each endpoint shows when it started
  failing and until when its previous secret signs (the model's
  `Standing`). Creating an endpoint, rotating its secret and changing its
  headers go through the server's routes (`/api/webhooks/endpoints`,
  `#webhooks/issue.ts`), which draw the secret, seal the header values
  and answer the secret this once; their refusals carry the model's tag
  as `code` with its fields. Headers are rows (`HeaderRow`): a saved one
  shows its name and its value as "set", never the value, and keeps it
  unless typed again; a change sends the whole list, a saved row without
  a value by its name alone (the server keeps its value). Values are
  typed in password fields. There are no partner endpoints. Every string
  is in the `Webhooks` namespace, en and fr.
- Two-step verification (`TwoStep` catalogue): the sign-in form asks for
  the second step in place (`TwoStepChallengeView`, its state in
  `sign-in-form.tsx`) when the answer has `twoFactorRedirect`, so an OAuth
  authorization's signed query is kept: never set the client plugin's
  `twoFactorPage`. The security and access page's `TwoStepSection` draws the key's QR
  code in the browser (`qrcode.react`, SVG) beside the key as text; the
  URI and the recovery codes stay in component state, sent nowhere but to
  Better Auth's routes, never logged. A workspace that requires it shows
  `TwoStepRequiredNotice` instead of its pages to a member without it
  (`(app)/[workspaceId]/layout.tsx`, from the session's
  `twoStepEnabled` and the `Members` view); a call refused later for want
  of it is the models' `SecondStepRequired`, worded from the `Refusals`
  catalogue. The owners' switch is `settings/security`
  (`WorkspaceSecurityForm`, the access model's `RequireTwoStep`).
- Articles (`#articles/*`, `components/articles/`, the `Articles`
  catalogue, under Blogs in the sidebar at `/blogs`) are the blogs
  model's and go to a website, a social account on a site platform
  (`sitesOf`, `sitesAtom`, `#articles/sites.ts`, from the `Roster`). The
  composer's posts read social channels only (`socialChannelsOf`, the
  posts area typing its channels `SocialChannel`). The body's editor
  (`rich-text-editor.tsx`) is StarterKit with only what the blogs
  model's body takes (`Article/Body.ts`: headings 2 to 4, no underline,
  links on http, https or mailto) and `ArticleImage`, a library file by
  its asset id, shown by its description, never an address kept in the
  article: add a node or a mark to the model's body first.
- The Channels page (`ChannelsSettings`, its view `ChannelListView`, the
  social accounts model's `Roster`, live) is a list (DESIGN.md, "Pages"):
  views, the Filter's Platform, Type and Feature, and Display's ordering
  (`orderedChannels`, by when each was connected) in the address
  (`#channels/channel-filter.ts`), the toolbar over the empty state too,
  no connecting on it. A row says by when a channel must be reconnected
  (only for a token Peal cannot renew), and that one turned off will
  need reconnecting; a channel waiting for room in the plan shows with
  its own badge. New channel opens `…/channels/new` (`NewChannel`): the
  catalogue (`PlatformCatalogueView`) of `connectablesOf` (the connect
  routes' listing, `GET /api/v1/social-accounts/connect`, the websites
  by key and the chats it names), then one platform's `ConnectForm` at
  `…/channels/new/<platform>` (named with `PageTitle`; Instagram's and
  LinkedIn's ways in from the listing's `logins`), which reconnecting
  opens too (`?account=<id>`). Slack connects with a sign-in button, as
  Pinterest and Snapchat do (`buttonPlatforms`), the channel picked on
  Slack's page. A chat connects with `ChatFields` (`connect-chat.tsx`):
  Discord's webhook address, or Telegram's bot token and chat, typed in
  password fields, each refusal worded with its fix (`chat.<reason>` in
  `ChannelsPage.errors`); the card links the docs page where
  `PEAL_DOCS_URL` is set, and a chat's channel reconnects through the
  same form (`ReconnectChat`). A website connects with `WebsiteFields`
  (`connect-website.tsx`): the application password goes to the server
  once, and a site's channel reconnects through the same form, as it has
  no sign-in. The toasts name the account connected. What Peal does on a
  platform is `featuresOf` (`#channels/platform-features.ts`): analytics
  from the analytics model's own list (`countedPlatforms`, not yet the
  server's `CountedPlatforms` answer), comments from `inboxPlatforms`,
  and `messagePlatforms`, which the inbox's message settings read too; a
  feature Peal gains is added there.
- The panel header's breadcrumb is `navigationOf`'s `breadcrumb.trail`:
  the steps a page is nested under (`Crumb`), each a link
  (`crumbHrefOf`) that `WorkspaceShell` renders. A page nested under
  another gets its steps there (`trailOf`), never a "Back" link of its
  own; one that names its item (`PageTitle`) keeps them.
