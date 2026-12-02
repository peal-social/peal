# Peal

Peal is a social media scheduling platform: teams write posts once, schedule
them across platforms, and see how they perform, at [peal.social](https://peal.social). It
is open source under the Apache License 2.0 (in [`LICENSE.md`](LICENSE.md),
with the root `NOTICE`: Copyright 2026 Peal), every package included:
anyone may use, change and self-host it. A package that is installed or
copied on its own (`peal-contract`, the skills) keeps its own `LICENSE` and
`NOTICE`. The n8n node (`peal-n8n`) is the one exception: MIT, as n8n
requires of a community node, with its own `LICENSE.md`. Every `package.json` names its licence (SPDX, `Apache-2.0`, `MIT` for the n8n node), the repository
(https://github.com/peal-social/peal, with its folder), its homepage and where
issues go; README.md's "Licensing" says the same for readers.

## Migration to Alchemy

This branch replaces the server, the contract and the command line with
packages built on Alchemy (`@alchemy.run/domain` on Effect Cluster, and
Alchemy's infrastructure as code). [`MIGRATION.md`](MIGRATION.md) is the map
and the state of the work. `peal-load` is parked until it is ported:
tagged `parked`, which the root scripts and CI leave out, and listed in
`parked` in `oxfmt.config.ts`. `peal-web` is ported whole: every
screen calls the domain models' Apis or the server's own routes. The rules in
this file that describe the old server apply to `main`, which keeps its code
to port from, and say so.

Until its rename, the product carried the placeholder name "acme". That name
is gone from the repository and must not come back, in any case or form; the
only `acme` left is Caddy's ACME certificate issuer, a protocol, in the
Uptime stack's `src/Caddyfile.ts`.

Nx projects live directly under `packages/`, but for the domain models, one
per model under `packages/peal-domain/`, and the stacks, which have
one per stack or tool under `packages/peal-stacks/`:

- `peal-domain`: the domain models on `@alchemy.run/domain`, one Nx project
  each, all sixteen hosted by the server: `short-links`, `audit-logs`,
  `access` (workspaces, members, roles, invitations, API keys, deleting a
  workspace and closing an account), `billing`, `social-accounts`,
  `media`, `publishing` (which also holds the text rules clients count
  with, `peal-domain-publishing/Rules/PostText`), `inbox`, `analytics`,
  `ads`, `blogs`, `webhooks`, `notifications`, `legal`, `assistant` and
  `agent`. What more than one of them names is `peal-domain-shared`. Its
  [README](packages/peal-domain/README.md) gives the layout and the
  dependency rule of every package built on them.
- `peal-contract`: the public HTTP API over the domain models (Effect
  `HttpApi` groups, their schemas and errors) and its OpenAPI document,
  `out/openapi.json` (`nx run peal-contract:generate`), which the docs
  render and the SDK is generated from. It also carries the former
  contract's plain value modules the site, the docs and peal-ui read, by
  path (`peal-contract/rate-card`, `peal-contract/data-processing`,
  `peal-contract/platform`).
- `peal-sdk`: the TypeScript SDK, `@peal-social/sdk` on npm, generated from the contract's document
  by hey api, committed, with no runtime dependency.
- `peal-server`: hosts every domain model on Effect Cluster: the Drizzle
  stores and their migrations, the adapters of the models' ports (the
  platforms, the payment provider, the bucket and the probe, the mailer),
  what one model tells another, the public API's handlers, the redirect,
  the staff routes, MCP, Better Auth, a local entry and the runtime classes
  the App stack deploys (`src/Docker/`).
- `peal-ai`: the AI processes on `@alchemy.run/ai` (the agent and the
  writing tasks), the language models they run on and the harness of their
  sessions, which the server runs.
- `peal-mcp`: the MCP tools over the domain models' Apis, with its own lists
  of what an agent gets, which the server serves at `/mcp`.
- `peal-emails`: the emails the server sends, with React Email: their words
  in both languages, their templates and their previews, shipped as sources.
- `peal-ui`: the design system, shipped as sources that apps compile:
  shadcn/ui's look (Nova style, lucide icons) on ui-sdk's behaviour, the
  Tailwind CSS v4 theme and the Geist fonts.
- `peal-web`: the Next.js App Router app, with next-intl, `@effect/atom-react`,
  Better Auth's client and Tiptap, calling the domain models' Apis over the
  Domain protocol (`src/api/`).
- `peal-cli`: the `peal` command line over the domain models' Apis, one
  subcommand per domain.
- `peal-n8n`: Peal's community nodes for n8n,
  `@peal-social/n8n-nodes-peal` on npm (MIT): the Peal node over the public
  API and the Peal Trigger over its webhooks, on n8n's own toolchain
  (`@n8n/node-cli`, TypeScript 6, CommonJS), released from the Release
  workflow.
- `peal-n8n-e2e`: the n8n nodes in a real n8n (Docker), against the
  server's local entry, by hand and in CI's `n8n` job, never in
  `bun run test`.
- `peal-docker`: the development compose stack, the images the App stack
  builds (the web app's; the site and docs on nginx; the blog's; Postgres
  with pgBackRest), the telemetry configuration, and the production stack
  (`compose.production.yaml`) that Ansible's release runs on `main`'s images
  until the cutover (`packages/peal-stacks/app/CUTOVER.md`).
- `peal-docs`: the documentation site (Blume), with the API reference rendered
  from the contract's `openapi.json`.
- `peal-site`: the static marketing site (Astro), with the legal pages that
  platforms ask for during app review.
- `peal-blog`: Peal's own blog at `peal.social/blog`: EmDash on Astro's Node
  adapter, in the site's chrome (from `peal-ui`), with its own database on
  the stack's Postgres and its own bucket. A self-hoster does not run it.
- `peal-skills`: the agent skills, in the Agent Skills format, one folder
  each under `skills/`, Apache-2.0 with a `LICENSE` in each.
- `peal-e2e`: end-to-end browser tests with the e2e runner (`e2e`,
  `@e2e-dev/web`). Each run starts the server and the web app's production
  build itself (`scripts/serve.ts`).
- `peal-load`: load tests by hand, never in CI: k6 against the server on a
  `…scale` database, publishing to a fake Mastodon instance.
- `peal-stacks`: Peal's stacks, what runs its own instance, one Nx project
  per folder. On Alchemy: `app` (`peal-stacks-app`), the server on Docker
  with its Postgres and telemetry; `cli-image` (`peal-stacks-cli-image`),
  the command line's image on GHCR, which each release deploys;
  `account` (`peal-stacks-account`) and
  `environment` (`peal-stacks-environment`), what Peal has at Cloudflare,
  applied; `servers` (`peal-stacks-servers`), Peal's servers (the
  sandbox's at Hetzner Cloud, production's dedicated one);
  `providers` (`peal-stacks-providers`), Peal's own providers for PostHog
  and Resend; `github` (`peal-stacks-github`), the Homebrew tap
  and the release's repository variables; `telemetry`
  (`peal-stacks-telemetry`), the datasets, ingest tokens and alerts at
  Axiom; `uptime` (`peal-stacks-uptime`), the uptime monitor
  and the public status page, on the sandbox's server. `pulumi`
  (`peal-stacks-pulumi`) is frozen: the Cloudflare stacks adopted what it
  made, and it is never applied again. `ansible` (`peal-stacks-ansible`)
  configures Peal's servers and releases to them (Python, managed with uv);
  the sandbox's server is now the Servers and App stacks'.

Work from the repository root unless a command names another directory.

## Guides

This file holds what applies everywhere. A package's own rules are in its
`AGENTS.md`, and each server context's in its folder under
`packages/peal-server/src/`. Read a package's or a context's guide before
changing its code, its tests included, and each one's when a change crosses
several:

- [`packages/peal-domain/README.md`](packages/peal-domain/README.md): the
  domain models, and the contract, server, MCP server and command line over
  them; a model's own `AGENTS.md` where it has one.
- [`packages/peal-server/AGENTS.md`](packages/peal-server/AGENTS.md): the
  server that hosts them, and a guide per folder of `src/` that has rules
  of its own (`Platforms`, `Access`, `Analytics`, `Billing`, `Docker`,
  `Media`, `Outbound`, `Webhooks`).
- [`packages/peal-contract/AGENTS.md`](packages/peal-contract/AGENTS.md),
  [`packages/peal-sdk/AGENTS.md`](packages/peal-sdk/AGENTS.md),
  [`packages/peal-cli/AGENTS.md`](packages/peal-cli/AGENTS.md),
  [`packages/peal-mcp/AGENTS.md`](packages/peal-mcp/AGENTS.md) and
  [`packages/peal-ai/AGENTS.md`](packages/peal-ai/AGENTS.md): the public
  API, its SDK, the command line, the MCP tools and the AI processes.
- [`packages/peal-n8n/AGENTS.md`](packages/peal-n8n/AGENTS.md): the n8n
  nodes, the rules n8n sets for them, and their release, and
  [`packages/peal-n8n-e2e/AGENTS.md`](packages/peal-n8n-e2e/AGENTS.md):
  their run in a real n8n.
- [`packages/peal-web/AGENTS.md`](packages/peal-web/AGENTS.md): the web front.
- [`packages/peal-ui/AGENTS.md`](packages/peal-ui/AGENTS.md): the design
  system, and the consent notice and measurement the site, the docs and
  the blog share.
- [`packages/peal-emails/AGENTS.md`](packages/peal-emails/AGENTS.md): the
  emails.
- [`packages/peal-skills/AGENTS.md`](packages/peal-skills/AGENTS.md): the
  agent skills.
- [`packages/peal-e2e/AGENTS.md`](packages/peal-e2e/AGENTS.md): the end-to-end
  tests.
- [`packages/peal-load/AGENTS.md`](packages/peal-load/AGENTS.md): the load
  tests, and how to read their figures.
- [`packages/peal-docs/AGENTS.md`](packages/peal-docs/AGENTS.md): how a docs
  page is written.
- [`packages/peal-blog/AGENTS.md`](packages/peal-blog/AGENTS.md): the blog,
  its settings, and the paths it must never route.
- [`packages/peal-docker/AGENTS.md`](packages/peal-docker/AGENTS.md): the
  compose files, telemetry and alerting.
- [`packages/peal-stacks/AGENTS.md`](packages/peal-stacks/AGENTS.md): the
  stacks and their layers, and
  [`packages/peal-stacks/ansible/AGENTS.md`](packages/peal-stacks/ansible/AGENTS.md):
  the servers.

## Work and verify

- Use the Bun version in [`.bun-version`](.bun-version) and the Node version
  in CI's [setup action](.github/actions/setup/action.yml). Install with
  `bun install --frozen-lockfile`.
- For code changes, run `bun run check`, `bun run typecheck`, `bun run test`
  and `bun run build`, as CI does. Fix lint findings without inline
  suppressions; `bun run fix` applies what it can. `bun run test` needs
  Docker: the server's store suites start their own Postgres
  (`PEAL_TEST_DATABASE_URL` names another, never `DATABASE_URL`) and its
  billing suites stripe-mock, and skip, saying why, without it. The slow
  proofs (`*.prove.test.ts` cases behind `PEAL_PROVE_SLOW=1`) run in CI's
  nightly run only. `bun run test` does not run the end-to-end tests: run
  `nx run peal-e2e:e2e` too when a change touches the pages they visit (see
  [End-to-end tests](packages/peal-e2e/AGENTS.md)); each run starts the
  server's local entry and the web app's production build itself. On
  `main`, `bun run test` also checks the API against the last released one
  (`scripts/compat.ts`) and needs the development stack.
- CI (`.github/workflows/ci.yml`) runs those checks in parallel jobs, on
  pull requests and in the merge queue, and nightly on `main`; its `ci` job,
  which waits for the others, is the one check the ruleset requires.
  On a pull request, `scripts/ci-plan.ts` decides from the change's files
  and the projects Nx finds affected whether it needs Ansible's tests, the
  blog's smoke test and the end-to-end run, and fails a change that moves
  the contract's document without generating the SDK again; the merge
  queue runs every job, so the full suite passes before anything reaches
  `main`. Only a pull request's run is cancelled by a newer commit. Nx's
  graph follows imports only: a test that reads files in another package
  names them in the plan's rules, with a case in `scripts/ci-plan.test.ts`,
  whose project list must name every project. actionlint and zizmor
  (`.github/zizmor.yml`) check the workflows.
- Linters and formatters are as strict as they go: Ultracite's oxlint presets
  (core and anti-slop everywhere, plus the preset for each package's framework)
  with type-aware rules, and oxfmt. Each package has its own
  `oxlint.config.ts`. Parse values with Effect Schema rather than asserting
  types or checking `typeof`.
- `bun run check` ends with Knip (`knip.config.ts`): an unused file or
  dependency, or an unlisted one, fails it. A file a tool loads by
  convention, or a script run by hand, joins its workspace's `entry`
  there; delete what nothing uses rather than ignore it. `bun run knip`
  also prints the unused exports, a backlog the check leaves out, and
  Knip's MCP server (`.mcp.json`) runs it and reads its docs.
- Effect's language service (`@effect/tsgo`) checks Effect code in `tsc`:
  `scripts/patch-typescript.ts` patches the workspace's TypeScript, from
  the root `prepare` (a TypeScript it has no build for is a warning there)
  and from `bun run typecheck` (an error), and its errors and warnings fail
  typecheck. `typescript` and `@effect/tsgo` move together. Typecheck's
  cache reads `tsc --version`, which names the patch. The plugin and its
  options are in `tsconfig.base.json` (a package that sets `plugins` lists
  it again, and inherits the options); an unstable or experimental Effect
  module the code starts to use joins `allowedUnstableApis` or
  `allowedExperimentalApis` there, by module. A
  guard that fails is `return yield*` when every path returns a value, and
  otherwise `yield* ok ? Effect.void : Effect.fail(error)`, so
  `consistent-return` holds too.
- Type-aware lint reads generated types, so a package with a generator
  (`next typegen`, `astro sync`) gets a `typegen` target: `bun run check` runs
  every `typegen` first, and the package's `typecheck` depends on it. It
  then runs each project's own `check` target (the n8n node's lint) and
  Ultracite.
- A schema and its type cannot share a name: name a non-class schema `XSchema`,
  with `export type X = typeof XSchema.Type`. Entities and value objects are
  `Schema.Class`, which is both.
- One class per file: give each error its own file, named after the class.
- Write `x.pipe(Effect.map(f))`, not `Effect.map(x, f)`, which
  `unicorn/no-array-method-this-argument` mistakes for an array `thisArg`.
- Tests run under vitest on Node, so code under test cannot use `Bun.*`.
  The web app (and on `main` the server and the command line) turns
  vitest's isolation off (`isolate: false`): a worker's files share its
  modules, so keep no state in a module that one test file could leave for
  the next. Inside
  `it.effect`, assert with `assert` from `@effect/vitest` (the lint rules
  report `expect` there as outside a test); in plain `it`, use `expect`.
- `layer(...)` from `@effect/vitest` builds its layers once for the block, and
  `Layer.fresh` rebuilds only the outer layer: a test that needs a layer
  configured differently (a probe without ffprobe, a store that answers
  nothing) goes in a `layer(...)` block of its own.
- On `main`, server test helpers shared between folders import through
  `#test/*` (`test/<context>/support.ts`); production code never does,
  which the lint rules refuse. Here they are `test/support.ts` and
  `test/<Model>/support.ts`, imported by relative path.
- `bun build --compile` leaves a `.<hash>.bun-build` copy of Bun (about 90 MB)
  in the working directory when Bun is read-only, as Homebrew installs it.
  Compile through a script that deletes it, like `main`'s
  `packages/peal-cli/scripts/build.ts`.
- Pin every dependency to the exact latest release, and commit `bun.lock` with
  dependency changes, `packages/peal-stacks/ansible/uv.lock` with Python ones.
  `peal-sdk`'s TypeScript is the exception: its generator calls TypeScript
  6's compiler API, which 7 does not have (`packages/peal-sdk/AGENTS.md`).
  Dependabot (`.github/dependabot.yml`) proposes the upgrades weekly, grouped;
  a new package joins its group there. Alchemy's and distilled's packages are
  the exception: they follow the newest build of each one's `main`, pinned
  by commit on their preview registries (`https://pkg.alchemy.run/<package>/<commit>`,
  `https://pkg.distilled.cloud/<package>/<commit>`, one commit per
  registry), never `branch:main`. Dependabot cannot read those, so
  `scripts/upstream-builds.ts` moves them every day
  (`.github/workflows/upstream-builds.yml`, one pull request; `--check` by
  hand). A package that another of the same build names by content
  (`@alchemy.run/ai`, which `@alchemy.run/pi` depends on;
  `@distilled.cloud/core`) is pinned by that content, so one copy installs.
  A distilled package may follow an open pull request's build, pinned as
  its preview comment gives it (`…/<package>/pr:<number>:<commit>`): the
  daily run follows the pull request's newer builds, moves the package to
  main's build once it merges, and `--check` fails if it closes unmerged.
- A change to the contract regenerates the SDK in the same change:
  `bun nx run peal-sdk:generate`, which writes the contract's document
  first. `peal-sdk`'s tests and CI's plan fail while the document and the
  SDK's `src/generated/openapi.sha256` part. (On `main`: `bun run
  sdk:generate`, with Docker, then `bun run sdk:build`, and CI's `sdks`
  job.)
- `bun run test` also runs ansible-lint (production profile),
  `ansible-playbook --syntax-check` and the pytest suite in `tests/` on
  `packages/peal-stacks/ansible`, through uv (`nx run peal-stacks-ansible:test`). Its release
  and uptime tests run images in Docker (Postgres's base image, Gatus, Caddy,
  BusyBox), and skip without Docker. Each of its commands reads stdin from
  `/dev/null`: Nx gives every task the same stdin, a Node task reading it
  makes it non-blocking for all of them while it runs, and Ansible then
  refuses to start ("requires blocking IO"), which ansible-lint reports as
  "Unable to find a working copy of ansible executable".
- Define Nx target defaults in [`nx.json`](nx.json) and package targets in
  `project.json`. Declare build dependencies and cache outputs there. Keep
  tests uncached.

## Read the sources, not memory

Effect 4 and its language service, Drizzle 1.0, Better Auth, the AT Protocol
OAuth client, Stripe's SDK, ui-sdk, Tiptap, Blume, Astro, the e2e runner and
Ultracite's presets move faster than any training data. `bun run references`
(`scripts/references.ts`, which skips a package not installed) clones each
one's source, at the version this workspace installs, into
`.local/references/<name>` (ignored by Git, Nx and the linters). Read the code,
tests and docs there before using an API, and rerun the command after an
upgrade. Effect also ships agent docs in `.local/references/effect/ai-docs`,
Next.js ships its docs in `packages/peal-web/node_modules/next/dist/docs`,
and the AI SDK its own in
`packages/peal-docs/node_modules/@ai-sdk/anthropic/docs` (the docs'
assistant; on `main`, the server's too). Alchemy and
distilled are read in their clones, `.local/alchemy` (its docs under
`website/src/content/docs/`, its skills, its `CHANGELOG.md`) and
`.local/distilled`: keep each at the commit the workspace pins
(`bun scripts/upstream-builds.ts --check` prints both), so what you read is
what is installed.

## Design

[`DESIGN.md`](DESIGN.md) is the design system: the colours of the mark,
type, shape, the frame (PealCreative and PealAPI, the drill-down sidebar, the bottom
bar) and the page patterns. Read it before changing a screen of the web
app, the site or the docs. Peal is light only: no dark mode, no `dark:`
class in Peal's own code.

[`packages/peal-docs/WRITING.md`](packages/peal-docs/WRITING.md) is how Peal's words read: the voice, the
layout of a page and the code samples, for the docs, the site and the
app's text, with a sample per kind of text for the humanizer skill.

Look for patterns through the MCP servers in `.mcp.json` (shadcn/ui's
registry, and 21st.dev's with `TWENTYFIRST_API_KEY`), then build them from
peal-ui and its theme: a reference is a starting point, not code to paste.

## Development stack

- Start Postgres, the S3 store (SeaweedFS), Mailpit and the telemetry stack
  with `bun nx run peal-docker:up`, which waits until every service is healthy.
  Stop it with `bun nx run peal-docker:down` (`-- --volumes` also deletes the
  data). The [contributing guide](.github/CONTRIBUTING.md) lists the ports.
- On this branch the server's local entry (`bun nx run peal-server:dev`)
  needs none of it: the models, Better Auth, the bucket and the mail are in
  memory, unless `SMTP_URL` or `RESEND_API_KEY` sends the mail out and
  `OTEL_EXPORTER_OTLP_ENDPOINT` the telemetry. A developer's stage of the
  App stack runs its own Postgres, Mailpit, S3 store and payment mock. Its
  tests start their own containers (see above). The bullets below about
  the server describe `main`'s.
- On `main`, outside production, the server defaults every outside service to this stack:
  `PEAL_S3_*` to SeaweedFS, `SMTP_URL` to Mailpit, `PUBLIC_URL` to
  `http://localhost:3001`. Only `DATABASE_URL` has no default.
- Browsers upload media straight to the bucket: run
  `bun nx run peal-server:media-cors` once per bucket. It puts the upload CORS
  rule on the bucket `PEAL_S3_*` names, for `PUBLIC_URL` and
  `TRUSTED_ORIGINS`, keeps the bucket's other rules, and changes nothing when
  run again.
- Server tests run against the Postgres that `DATABASE_URL` names, and write to
  it. With the stack up, use
  `DATABASE_URL=postgres://peal:peal@127.0.0.1:15432/peal`. They read the
  emails they send from the stack's Mailpit (`SMTP_URL` and `MAILPIT_URL`
  override it), store media in its SeaweedFS under `tests/media/`
  (`PEAL_S3_*` override it), and call its stripe-mock (`STRIPE_MOCK_URL`
  overrides it). CI runs its own Postgres, Mailpit and stripe-mock, pinned
  by digest, and starts SeaweedFS from `compose.yaml`.
- Tests that share a database with a running dev server share its jobs: leave
  no post scheduled or job waiting when a test ends, or the dev server runs
  it. Give each run its own database or `PEAL_S3_KEY_PREFIX` when several run
  at once.
- Suites run at once on one database, and a killed run leaves its rows
  there. A test that reads or sweeps everything due (a feeds poll, a
  purge) counts only its own rows, or first deletes what an earlier run
  left in the years it runs in.
- The usage-snapshot suite (`test/app/workspace-snapshot.test.ts`) runs
  the server's daily jobs, which reach every row of their database. It
  runs them on a second database beside the one `DATABASE_URL` names,
  named after it with `_snapshot` (`ownDatabase`, which needs `CREATEDB`).
  The suite of a new account's welcome (`test/app/new-account-welcome.test.ts`),
  which runs the server's workers and crons, has one too, `_welcome`.
  Whoever drops the first database drops those too.
- A server on a scratch database sets its own `PEAL_S3_KEY_PREFIX`: the
  bucket's media folder belongs to one database, whose media sweeps delete
  what it does not know of (off outside production unless
  `PEAL_MEDIA_SWEEPS=on`).
- To run a second stack beside another, set `COMPOSE_PROJECT_NAME` and the
  `PEAL_*_PORT` overrides listed in `packages/peal-docker/.env.example`.

## Self-hosting

Every outside service sits behind a port with a self-hostable default, so a
self-hoster needs only Postgres and an S3-compatible store. The list below
is `main`'s server; which of its settings the new server reads, and what
it reads besides, is the docs' environment variables page:

- storage: any S3 API (R2 in production, SeaweedFS in development), with the
  upload CORS rule that `media-cors` writes;
- email: Resend or SMTP (Mailpit in development);
- billing: Stripe, off when no key is set (nothing limited); Peal Cloud
  bills per connected account and by use, in US dollars, as the rate card
  (`peal-contract/rate-card`) says;
- ads: off until `PEAL_ADS` is `read` or `spend`, with the operator's own
  Meta app holding the ads permissions, and Google Ads, read only, once
  `PEAL_ADS_NETWORKS` names `google` with its own OAuth client (see
  `packages/peal-server/src/ads/AGENTS.md` on `main`);
- captcha: Turnstile, off when no key is set;
- support chat: Crisp, off until a website's id is set
  (`PEAL_CRISP_WEBSITE_ID` for the app, `SITE_`, `DOCS_` and
  `BLOG_CRISP_WEBSITE_ID`), loaded only once someone opens it (peal-ui's
  guide, "The support chat");
- product analytics: PostHog, off until `PEAL_POSTHOG_KEY` is set, events
  from the server only, ids, enums and counts only (see
  `packages/peal-server/AGENTS.md` on `main`);
- sign-up: anyone, unless `PEAL_SIGN_UP=invitation` (an invitation's link
  with its address, and the first account only);
- AI: an Anthropic key, or any OpenAI-compatible endpoint that serves
  `/chat/completions`; the writing assistant is off until `PEAL_AI_PROVIDER`
  is set, and its images until `PEAL_AI_IMAGE_PROVIDER` names an
  OpenAI-compatible endpoint that serves `/images/generations`;
- sign-in providers: Google (`GOOGLE_SIGN_IN_CLIENT_*`) and one OpenID
  Connect provider (`PEAL_OIDC_*`), off until set, beside the password;
- rate limit: `PEAL_API_REQUESTS_PER_MINUTE` per key and per application
  (600), on Postgres; where billing is on, the free tier gets the rate
  card's 60 per billing account, and staff may set a workspace's own;
- documentation links: `PEAL_DOCS_URL`, unset by default, for the links the
  discovery documents give;
- product analytics: PostHog, off until `PEAL_POSTHOG_KEY` is set, and
  the web app's measurement, which asks each person, off until
  `PEAL_POSTHOG_WEB` is `on` too;
- the site's, the docs' and the blog's measurement: off until their key
  and host are set (`SITE_POSTHOG_*`, `DOCS_POSTHOG_*`, `BLOG_POSTHOG_*`),
  then counted without a cookie until a visitor answers peal-ui's consent
  notice; `PEAL_POSTHOG_SITE=on` has the web app relay their events and a
  sign-up link a visitor who allowed it;
- telemetry: OTLP export of logs, metrics and traces only when
  `OTEL_EXPORTER_OTLP_ENDPOINT` is set (`src/app/observability.ts` defaults
  each `OTEL_<SIGNAL>_EXPORTER` to `otlp`; set one to `none` to turn that
  signal off). Traces are head-sampled as `OTEL_TRACES_SAMPLER` and
  `OTEL_TRACES_SAMPLER_ARG` say (`src/app/trace-sampling.ts`): one in ten
  in production, all elsewhere. Whatever the ratio, the spans in
  `alwaysSampledSpans` (each publishing attempt) are sampled, and a span of
  an unsampled trace is still exported when it ended in a defect, when the
  server failed the request (5xx) or when it lasted `slowSpan` (10 s), with
  its parents (`SampledSpan`). Never alert or count on spans, which are a
  sample: count in a metric (`peal.http.requests`, which the request alerts
  read) or a log.

- Self-hosters deploy the App stack (`packages/peal-stacks/app`) to their
  own Docker swarm, as a stage with `PEAL_STAGE_KIND=self-host`: the Api
  service and the cluster's runners, Postgres, the telemetry and the web
  app, with Caddy in front (`src/Proxy.ts`), which terminates TLS. There is
  no Compose file for self-hosters: the old one ran the former server.
- Route `/api/*` and `/.well-known/oauth-*` to the server, or let the web app
  forward them, and everything else to the web app.
- Document every setting a package reads in the docs' environment variables
  page, in English and French, in the same change, the stacks' and the
  web app's included. A setting the server's runners read also joins
  `packages/peal-server/src/Docker/RunnerSettings.ts`, or a deployed
  runner never gets it. The blog is the
  exception: Peal's own, in a profile self-hosters never run, its settings
  are in its guide and the Ansible README.

## Docs and marketing site

- Docs pages live in `packages/peal-docs/docs/`: English at the root, French in
  `docs/fr/` under the same file names. Pin each heading's anchor with `[#id]`
  so links work in both languages. Each tab is a folder (`guides/`,
  `platforms/`, `developers/`, `self-hosting/`; the loose pages are Get
  started, ordered by `sidebar.order`). A folder's `meta.$.ts` orders its
  pages for both languages and gives its English label; `fr/<folder>/meta.ts`
  spreads it and gives the French one, since a locale's meta replaces the
  shared one. DESIGN.md's Docs section says what belongs where. One page is
  one task for one reader, with a one-sentence `description` (its line in
  `llms.txt`). A page that moves leaves a redirect in `blume.config.ts`.
- What a post may hold on each platform comes from `peal-domain-publishing/Rules/PostText`
  through `platform-variables.ts` (`{{platform-<slug>-<field>-<locale>}}`);
  a new platform needs its entry there and its page in `platforms/`.
- `theme.css` maps Blume's tokens onto peal-ui's `tokens.css`: give the docs
  no colour of their own.
- Every docs target depends on `peal-contract:generate`, so the reference
  matches the contract. `nx run peal-docs:test` runs `blume validate --strict`.
- Do not run `blume build` or `blume check` while `blume dev` runs in the same
  package: they share the generated runtime in `.blume/` (typecheck uses
  `--isolated` for that reason). Leave Blume's own TypeScript 6 alone.
- The site's pricing page (`src/pages/[...locale]/pricing.astro`, its
  logic in `src/pricing.ts`) and the docs' **Plans and billing** page
  (`docs/guides/workspace/billing.mdx`, with the variables of
  `pricing-variables.ts`) show the contract's rate card and never type a
  figure (`test/pricing.test.ts`): US dollars, in every language, and no
  exchange rate. The docs page shows each price excluding VAT and with
  France's VAT; the site's shows prices excluding VAT, and says once,
  after the rate card, that French VAT applies, at the rate card's rate. A
  figure the rate card marks as awaiting a decision shows as coming
  (`comingMeters`). The site's calculator prices any count with the
  contract's sums (`test/graduated.test.ts`); the docs page works out the
  rate card's `pricingExamples`, a part month with `accountsCharge`, as
  the invoice bills it. The legal pages'
  plans section follows it, pointing to the pricing page for figures.
- Site strings live in `packages/peal-site/src/i18n/messages.ts`, legal
  documents in `src/content/legal/<locale>/<document>.md`, each listed on
  `/legal` (`src/legal-page.ts`). The terms and the legal notice name the
  consumer mediator (SAS Médiation Solution, membership MS/26/F10D6096), as
  the French Consumer Code asks. The header's
  and the footer's strings and links, which the blog
  shares, live in `packages/peal-ui/src/lib/site/` as plain TypeScript
  (no Astro there). A legal
  document is published in force: `draft: true` (banner and noindex) is
  for one the owner asked to hold back, and no note to counsel stays in a
  page. Never replace a [bracketed placeholder] with a guess: leave out the
  sentence whose fact does not exist yet, and say so.
- The changelog is the site's (`/changelog`, with an RSS feed per
  language), never the docs': one entry per release's change worth telling,
  `src/content/changelog/<locale>/<YYYY-MM-DD>-<slug>.md` in every
  language, written in a pull request before the release, and its `post`,
  in English, goes to Peal's accounts, once, when production ships it
  (CONTRIBUTING's pull requests; the release, `scripts/app-release.ts`,
  run by the App stack's production deploy: its guide's "The release").
- The privacy policy's retention table is the registry's
  (`peal-contract/data-processing`), which `nx run peal-site:test` checks
  in both languages: change the registry, then the table.
- TypeScript 7 does not read `.astro` files, and `astro check` refuses it: keep
  page logic in typed `.ts` modules and `.astro` files thin. Name files in
  kebab-case.
- `nx run peal-docs:build` and `nx run peal-site:build` write each package's
  `dist/`, cached. Their settings are optional, and unset or empty turns the
  feature off: docs `DOCS_SITE_URL`, `DOCS_APP_URL` (the sidebar's button
  to the app), `DOCS_POSTHOG_*` and `DOCS_PRIVACY_URL` (measurement and
  its consent notice, on with a key and a host), `DOCS_ASSISTANT_MODEL` (the assistant, which makes `dist/` a Node server,
  the `docs` image, instead of static files) and `DOCS_TURNSTILE_SITE_KEY`;
  site `SITE_URL`, `SITE_DOCS_URL`, `SITE_APP_URL`
  (the header's Log in and Get started, and the footer's links to the
  app's contract functions), `SITE_DISCORD_URL` (the Discord links),
  `SITE_POSTHOG_*` (measurement and its consent notice, on with a key and
  a host). Nx hashes them from the
  process environment only, not `.env` files: export them, or build with
  `--skip-nx-cache`.
- The site serves `/.well-known/security.txt` (`public/.well-known/`) for
  peal.social, with `security@peal.social`: move its `Expires` a year ahead
  before it passes.
- Run the site with `nx run peal-site:dev`: it sets `ASTRO_DEV_BACKGROUND=0`,
  because Astro otherwise detaches `astro dev` when an agent runs it.

## Environments

- `dev`: local, with the compose stack from `peal-docker`.
- `sandbox`: pre-production, with its own database, R2 bucket, Stripe sandbox
  and platform redirect URIs.
- `production`.

## Infrastructure

The servers' other rules are in
[`packages/peal-stacks/ansible/AGENTS.md`](packages/peal-stacks/ansible/AGENTS.md).

- Change the servers only through their code: the sandbox's through the
  Servers, App and Uptime stacks (a plan before every deploy, as each
  stack's guide says), production's through the playbooks in
  `packages/peal-stacks/ansible`; SSH
  is for reading (`sudo peal-compose ps`). Run `site.yml` with `--check
  --diff` before applying it, and keep every task idempotent: a second run
  reports no change. The inventory holds placeholders that `peal_preflight`
  refuses; nothing has been applied yet.
- Secrets are generated on the server and stay there. Do not copy them (the
  one exception, a planned move, is in
  [`packages/peal-stacks/AGENTS.md`](packages/peal-stacks/AGENTS.md)), print
  them, or give the server's credentials to other systems, GitHub included:
  `release.yml` builds the images on the machine running Ansible and uploads
  them. Credentials outside services issue come from a Git-ignored vault or
  are written on the server, and Ansible checks them by name only.
- Changing a server's size or adding any paid resource needs the owner's
  explicit approval.

## Public repository

- Everything committed is published: synthetic data only in tests and
  fixtures; no secrets, tokens or customer content in source, logs or test
  artifacts.
- A synthetic credential in a test never has the shape of a real one:
  write `sk_test_synthetic_…`, not a prefix followed by as many letters and
  digits as a real key has. GitHub's push protection reads every commit
  pushed, and refuses a branch for one such value, corrected later or not.
- CI's `secrets` job scans every commit with Betterleaks (pinned, with its
  checksum, in the CI workflow), by the rules and filter of
  `.betterleaks.toml`: a made-up value passes when it says `synthetic`,
  or is a credential for 127.0.0.1 or localhost. Make a value pass that
  way, never by widening the filter for one file. Run it locally with
  `betterleaks git . --config .betterleaks.toml --confidence medium
  --redact`. A secret it finds is published already: rotate it first.
- Never name a competitor or another product in this field, in code,
  comments, docs, commits, pull requests or issues. Describe the behaviour
  instead.
- Trail-code's learnings (`.trail/learnings/`) are committed, so published:
  save one only when asked, with these rules, and never from private notes,
  memory or links.

## Maintain these guides

Keep agent instructions in the guides: what applies everywhere here, a
package's rules in its own `AGENTS.md`, a server context's in
`src/<context>/AGENTS.md`, a module's in
`src/<context>/application/<module>/AGENTS.md`. Keep setup and development
steps in the [contributing guide](.github/CONTRIBUTING.md), and what Peal is, how to
self-host it and its licensing in the [README](README.md). Beside every
`AGENTS.md`, keep a `CLAUDE.md` holding `@AGENTS.md`, so both clients share
these instructions. This file is read in every session: keep it short, and put
a rule in the guide of the code it governs.
