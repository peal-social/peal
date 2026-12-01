# End-to-end tests

- Run them with `bun nx run peal-e2e:e2e`, which builds the web app and the
  site's e2e build first and is never cached. A run needs no database and
  no development stack: `scripts/serve.ts` starts the server's local entry
  (`packages/peal-server/src/Dev.ts`: every model in memory, the fakes for
  the platforms, the inbox, the sites, the ad networks, the payment
  provider and the bucket, `PEAL_TEST_ROUTES=on`) and `next start` on free
  ports, with the synthetic secrets in `e2e.config.ts`, and stops both
  when either exits. Each run starts from an empty server. It passes
  `next start` no `--hostname`: bound to 127.0.0.1, every page redirects
  to itself.
- The emails go to a Mailpit: the one `SMTP_URL` and `MAILPIT_URL` name
  (CI gives its own), or one `serve.ts` starts in Docker on free ports and
  removes at the end. The runner gives `serve.ts` only `PATH`, `HOME`,
  the temporary directories, `inheritEnv` and `env`: a variable the run
  needs from the shell joins `inheritEnv` in `e2e.config.ts`, as these two
  do. The journeys read the Mailpit's address from `.e2e/mailpit-url`
  only, never from the environment, so they read the one the server sends
  to. The server confirms every new address
  (`AUTH_REQUIRE_EMAIL_VERIFICATION=true`). The run writes where the
  journeys find things in `.e2e/` (`scripts/run-files.ts`): the Mailpit's
  address and the server's own, where its test routes answer (the web app
  forwards `/api` only).
- Install Chromium with `e2e-web install chromium`, from
  `packages/peal-e2e/node_modules/.bin`; CI adds `--with-deps` for the
  system libraries it needs. The server's media probe reads videos with
  `ffprobe`, which must be on the `PATH`.
- Write steps with exact locators (`screen`, `expect`) only, so tests need no
  model and run in CI. Find elements by role and label, and scope to `main`,
  `banner` or a named `navigation` when a name repeats.
- Sign up a new synthetic user each run (`member+<uuid>@example.test`, from
  `credentials.member`), confirm it with Confirm my address on the emailed
  link's page, and read its emails through Mailpit's API
  (`tests/support/mailpit.ts`). Accounts a test acts on rather than as sign
  up through the API with `confirmedAccount` (`tests/support/accounts.ts`)
  or `apiMember` (`tests/support/api-member.ts`, which also signs in and
  answers the cookie).
- What a database row did before is a test route now, on the server's own
  address (`testRoute`, `tests/support/session.ts`): `makeStaff` gives an
  account the staff role (`/test/staff`), `ageSessions` moves its sessions'
  sign-in back (`/test/sessions/age`), `seedChannel` connects a synthetic
  account through the fake platform as the member the browser is signed in
  as (`/test/connect`, `tests/support/channels.ts`), and `commentedPost`
  plants a comment on the fake inbox and runs the comments sweep
  (`/test/inbox/comments`, `/test/jobs/<name>`, `tests/support/followed.ts`).
  The rest goes through the models' Apis as the member, with the browser's
  cookie (`clientAt`, `memberOptions`, `tests/support/domain.ts`):
  `seedImage` and `seedVideo` upload real files (a PNG it draws, the
  committed `tests/fixtures/synthetic-video.mp4`) to the in-memory bucket
  and wait until the library lists them ready (`tests/support/media.ts`);
  `publishedPost` publishes to the fake platform; `seedLink` makes a
  connect link (`tests/support/links.ts`).
- A workspace's addresses are `/<id>/…` (`ws_…`); `openedWorkspace`
  (`tests/support/workspaces.ts`) answers the id the browser opened,
  through the setup step (`/create/<id>/channels`) and **Skip for now**
  (`[data-setup-skip]`), so every journey starts on the workspace's home.
- Signed in, the app's pages are in the account's language, whatever the
  address: `/fr/…` opens in English for an English account. A journey
  that reads them in French chooses French in the preferences, as
  `first-post.e2e.ts` does, or saves the account's language through
  Better Auth (`setAccountLanguage`).
- A list reads the publishing or the blogs model's index, which follows
  a command a moment later: the web app waits for its own tab's writes
  (`#publishing/written.ts`, `#articles/api.ts`), not for another tab's
  nor a page loaded anew. After a change, reach the list through the
  page's own links (the sidebar, the breadcrumb) rather than `app.open`.
- The run's server bills nobody: no payment provider is set, so nothing is
  limited, checkout and the portal answer 404, and the contract functions
  say this server sells no subscription (`upgrade-prompt.e2e.ts`,
  `contract-functions.e2e.ts`). A journey may connect as many channels as
  it needs.
- The run measures, against a stand-in for PostHog (`scripts/posthog.ts`),
  whose project configuration is the one PostHog's cloud served Peal's
  project (events to `/i/v0/e/`, replay after 10 s), and the journey's
  browser refuses `/i/v0/e/`, as tracker blockers do: the server and the
  web app get `PEAL_POSTHOG_WEB=on` and its address, and it writes every
  request it receives, decoded, to `.e2e/posthog-requests.jsonl`. Each
  member's home shows the consent card. `tests/usage-measurement.e2e.ts`
  reads the file: anonymous page views with nothing stored, then, once
  allowed, identified events with the workspace and a recording, and
  anonymous again once withdrawn, in place; no id passes from one consent
  to the next, and the relay forwards no header of the browser's but the
  request's type. The SDK drops a test browser's events as a bot's, so the
  journey makes the page read as a person's (`asPerson`); it writes the
  storage keys the SDK kept to `.e2e/posthog-storage.json`, which the
  privacy policy names. The server sends no product event of its own yet,
  so no journey reads one. Every journey runs in Chromium alone.
- The run serves the marketing site too (`scripts/site.ts`): the build
  `nx run peal-site:build-e2e` writes to `packages/peal-site/dist-e2e`,
  measured with the stand-in's token, served on a free port as nginx
  serves it, its `/pulse/` forwarded to the run's web app with the
  visitor's address in `cf-connecting-ip` (`203.0.113.7`), as the tunnel
  does. Its address is in `.e2e/site-url`. Site and app share the host
  name 127.0.0.1, so they share cookies, as peal.social's parent domain
  makes them. `tests/site-measurement.e2e.ts` reads the consent notice
  and what the stand-in received: cookieless page views before an answer
  and after **Don't allow**, the campaign labels alone of a query,
  **Cookie settings** and its focus, one visitor across pages once
  allowed (the cookies and storage keys the SDK kept go to
  `.e2e/posthog-site-storage.json`, which the privacy policy names),
  nothing for a browser that sends Global Privacy Control, a still notice
  with reduced motion, the notice at 320 and 375 px and at 1280 px in both
  languages (screenshots `.e2e/site-notice-*.png`), and the site's scripts
  against their gzip budgets (`.e2e/site-budgets.json`).
- A test may publish now: every platform is the fake one, which reaches
  nobody. Analytics' first read of a post comes at a fixed minute up to
  half an hour after it goes out, which no test route runs, so no journey
  reads a post's counts.
- A part of a page that loads after it moves what is below it, and an
  open list follows its field off the screen ("element is outside of the
  viewport"): wait for that part before opening a list beneath it.
- A page loaded anew (after a sign-out, a sign-in) loses what is typed
  before React takes its form over: wait for `settled`
  (`tests/support/settled.ts`) before typing.
- A toast's text is also in the page's live region, which keeps it after
  the toast has gone: find a toast inside the `region` "Notifications".
- A menu or popover that stays open after a choice is closed with
  `press("Escape")` before the page behind it is read. ui-sdk's trigger
  menu reads the field's keys in the capture phase: type with
  `browser.keyboard`, not `fill`.
- The journeys: `first-post` (sign up, confirm, a workspace, New
  channel's catalogue and breadcrumb, a draft counted once on the Drafts
  tab, scheduled, on the calendar, taken back, edited, cancelled, a
  YouTube draft's required options, a video, an invitation, French, a
  second member joining); `email-confirmation`; `setup-card` (the step
  offers the platforms that sign in on their own page, none with the
  fake, and Skip for now); `path-spellings`; `two-step`; `sessions` (the
  list, refused once stale, Sign out everywhere else, signing out and in
  from the account menu); `composer-comforts`; `tags`; `queues`;
  `csv-import`; `media-library`; `page-loads` (a new workspace's main
  pages, then again with three channels, with no error in the console:
  read the page's errors through an init script, as the runner gives no
  console); `review-link`; `connect-link`; `contract-functions`;
  `staff-console`; `upgrade-prompt` (the billing page of an unbilled
  server); `threads-analytics-inbox`; `blogs`; `agent`; `agent-skills`;
  `usage-measurement`; `site-measurement`.
- CI's `e2e` jobs run beside the others when Nx finds a change affects
  peal-e2e (the server, the web app and the site are its implicit
  dependencies, `scripts/ci-plan.ts`), with a Mailpit service: Chromium's
  suite in three shards (`e2e run --shard`, contiguous slices in file
  order that keep a serial journey's tests together). After a failure,
  read the report, traces and screenshots under `packages/peal-e2e/.e2e/`
  (CI uploads each job's, as `e2e-results-<part>`, for 7 days), and the
  server's and the web app's output in `.e2e/logs/app.log`.
