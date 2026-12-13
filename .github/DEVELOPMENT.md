# Developing Peal

How the repository is laid out and how to run, test and build each part of
it. To propose a change, read [CONTRIBUTING.md](CONTRIBUTING.md) first: its
quick start is enough for most pull requests, and this page is the reference
for the rest.

- [Architecture](#architecture)
- [Set up](#set-up)
- [Run the server and the web app](#run-the-server-and-the-web-app)
- [Development stack](#development-stack)
- [Check a flow end to end](#check-a-flow-end-to-end)
- [Database and generated files](#database-and-generated-files)
- [Docs, site, blog and emails](#docs-site-blog-and-emails)
- [Settings](#settings)
- [Checks](#checks)
- [End-to-end tests](#end-to-end-tests)
- [Production builds](#production-builds)
- [For maintainers](#for-maintainers)

## Architecture

An [Nx](https://nx.dev) monorepo on Bun, written in TypeScript with
[Effect](https://effect.website). The domain models are written once on
Alchemy's domain library: the server hosts them, the web app, the command
line and the MCP tools call their Apis, and the public HTTP API's contract,
from which the SDK is generated, is shaped over them.

| Package                                      | What it is                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| [`peal-domain`](../packages/peal-domain)     | The domain models on Alchemy's domain library, one package each              |
| [`peal-contract`](../packages/peal-contract) | The public HTTP API over the models (Effect `HttpApi`) and its OpenAPI       |
| [`peal-server`](../packages/peal-server)     | Hosts every model on Effect Cluster: stores, public API, MCP, deployment     |
| [`peal-sdk`](../packages/peal-sdk)           | The TypeScript SDK, generated from the contract's OpenAPI                    |
| [`peal-ai`](../packages/peal-ai)             | The AI processes (the agent, the writing tasks) on Alchemy's AI library      |
| [`peal-mcp`](../packages/peal-mcp)           | The MCP tools over the models' Apis                                          |
| [`peal-cli`](../packages/peal-cli)           | The `peal` command line over the models' Apis                                |
| [`peal-web`](../packages/peal-web)           | The web app: Effect UI (`effect/ui/*`), Vite 8, Node `src/server.ts`, Tiptap |
| [`peal-ui`](../packages/peal-ui)             | The design system: shadcn/ui's look on ui-sdk, Tailwind CSS v4, as sources   |
| [`peal-emails`](../packages/peal-emails)     | The emails the server sends, their words and previews, with React Email      |
| [`peal-docs`](../packages/peal-docs)         | The documentation, with the API reference from the contract's OpenAPI        |
| [`peal-site`](../packages/peal-site)         | The marketing site (Astro), with the legal pages                             |
| [`peal-blog`](../packages/peal-blog)         | Peal's blog (EmDash on Astro)                                                |
| [`peal-skills`](../packages/peal-skills)     | The agent skill and plugin for AI clients                                    |
| [`peal-n8n`](../packages/peal-n8n)           | The n8n community nodes                                                      |
| [`peal-e2e`](../packages/peal-e2e)           | End-to-end browser tests against the server and the web app's build          |
| [`peal-load`](../packages/peal-load)         | Load tests with k6, run by hand: the edge, the APIs and live reads           |
| [`peal-stacks`](../packages/peal-stacks)     | Peal's stacks on Alchemy, Dockerfiles, and Docker Compose self-hosting       |

The data lives in Postgres, one schema per bounded context, with Drizzle;
media in any S3 API; and logs, metrics and traces go out over OpenTelemetry.

The rules the code follows are in [AGENTS.md](../AGENTS.md),
[`packages/peal-web/AGENTS.md`](../packages/peal-web/AGENTS.md), and the
repository's lints and invariant tests (`scripts/repo-invariants.test.ts`).
Effect, Alchemy and distilled are vendored as read-only git subtrees under
`.repos/vendor/` at their pinned release tags, and `bun run references`
clones the other fast-moving frameworks Peal uses (Drizzle, Better Auth,
ui-sdk and others) into `.local/references/` at the installed versions. Read
them, not memory, before using an API. Never edit `.repos/`.

## Set up

You need Git, Bun (the version in [`.bun-version`](../.bun-version)) and
Node 26.13 or later. Docker (Engine 28 or later) is needed for the
development stack, the database and billing test suites, and the end-to-end
tests.

```sh
bun install --frozen-lockfile
bun run references                  # optional: clone framework sources into .local/references
```

`bun install` also patches the workspace's TypeScript, `tsrs` and Oxlint
with Effect's language service (`effect-tsgo patch --typescript --tsrs --oxlint`),
which reports mistakes in Effect code, such as an Effect that is never run,
as type errors. `@effect/tsgo` ships a build for each TypeScript / `tsrs`
version it supports: on a version it does not support, `bun install` warns
and `bun run typecheck` fails until the toolchain is moved to a supported
tuple.

To see those errors in your editor, use the workspace's TypeScript 7 instead
of the editor's own. In VS Code or Cursor, install the TypeScript 7 extension
and pick **Use Workspace Version** from the TypeScript version in the status
bar, or add to `.vscode/settings.json` what `bunx effect-tsgo setup --vscode`
proposes: `"js/ts.experimental.useTsgo": true` and
`"js/ts.tsdk.path": "./node_modules/typescript/bin"`.

## Run the server and the web app

```sh
PUBLIC_URL=http://localhost:3001 bun nx run peal-server:dev   # bun src/Dev.ts, http://localhost:8787
bun nx run peal-web:dev                                       # http://localhost:3001, French under /fr
```

The server's local entry runs every model, Better Auth and the scheduled
jobs in one Bun process, in memory: no database, no Docker, nothing kept
when it stops. Social platforms, the inbox, websites, metrics, ad networks
and webhook receivers are fakes. Email confirmation is off, and mail stays
in memory unless `SMTP_URL` (the development stack's Mailpit is
`smtp://127.0.0.1:11025`) or `RESEND_API_KEY` is set.

The web app forwards `/api/*` and the OAuth discovery documents to
`PEAL_API_URL` (`http://localhost:8787` by default). `PUBLIC_URL` makes the
server trust the web app's origin and put it in the emails' links. Open the
web app on `localhost`. In dev mode, `peal-web:dev` also starts the Effect
UI DevTools MCP server at `http://127.0.0.1:4774/mcp` (wired in
[`.mcp.json`](../.mcp.json)) so agents can inspect live component state and
dispatch messages directly.

Every app you can run from source:

| App               | Address                 | Command                      |
| ----------------- | ----------------------- | ---------------------------- |
| Server (API, MCP) | <http://localhost:8787> | `bun nx run peal-server:dev` |
| Web app           | <http://localhost:3001> | `bun nx run peal-web:dev`    |
| Marketing site    | <http://localhost:4321> | `bun nx run peal-site:dev`   |
| Docs              | <http://localhost:4322> | `bun nx run peal-docs:dev`   |
| Blog              | <http://localhost:4324> | `bun nx run peal-blog:dev`   |
| Emails' previews  | <http://localhost:4325> | `bun nx run peal-emails:dev` |

## Development stack

The local entry needs no services. The development stack gives you real
ones for the work that does: the blog's database and bucket, an S3 store,
and a Mailpit inbox to read the emails in.

```sh
bun nx run peal-stacks-dev:up              # start, and wait until healthy
docker logs --follow peal-dev-postgres     # follow one service's logs
bun nx run peal-stacks-dev:down            # stop, keeping the data
docker volume rm peal-dev-postgres peal-dev-seaweedfs peal-dev-mailpit  # then delete the data
```

| Service                       | Address                                     | Credentials                                                       |
| ----------------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| Postgres 18                   | `postgres://peal:peal@127.0.0.1:15432/peal` | user, password and database `peal`                                |
| S3 API (SeaweedFS)            | <http://127.0.0.1:18333>                    | key `peal`, secret `peal-development-secret`, bucket `peal-media` |
| SeaweedFS file browser        | <http://127.0.0.1:18888>                    |                                                                   |
| SMTP (Mailpit)                | `127.0.0.1:11025`                           | any user and password                                             |
| Mailpit inbox                 | <http://127.0.0.1:18025>                    |                                                                   |
| Stripe API mock (stripe-mock) | <http://127.0.0.1:12111>                    | any key that starts with `sk_test_`                               |

It is an Alchemy stack on your Docker engine
([`packages/peal-stacks/tooling/dev`](../packages/peal-stacks/tooling/dev)),
one per machine. Every port listens on 127.0.0.1 only. To change one, copy
`packages/peal-stacks/tooling/dev/.env.example` to
`packages/peal-stacks/tooling/dev/.env`.

### The App stack on your machine

To run the server as it runs in production (Postgres, two runners, the Api
service and the crons on Docker swarm), deploy this checkout's own stage:

```sh
docker swarm init                     # once
bun nx run peal-stacks-app:deploy     # prints the Api's url
bun nx run peal-server:flow -- <url>
bun nx run peal-stacks-app:destroy    # before you delete the checkout
```

The stage is named after the checkout and has its own Mailpit, S3 store and
payment mock. With `PEAL_TELEMETRY_OTLP_ENDPOINT` set, it also runs a
collector that sends its telemetry there.
[`packages/peal-stacks/README.md`](../packages/peal-stacks/README.md) says
more.

## Check a flow end to end

Two scripts drive a server over HTTP only. Start it with the test routes,
which drive the fakes, and a made-up Stripe key, which turns usage counting
on (the payment provider stays in memory):

```sh
SHORT_LINKS_TEST_ROUTES=on PEAL_TEST_ROUTES=on STRIPE_SECRET_KEY=sk_test_synthetic bun nx run peal-server:dev
bun nx run peal-server:drive -- http://localhost:8787
bun nx run peal-server:flow -- http://localhost:8787
```

`drive` signs two people up, issues a key and follows short links. `flow`
connects a social account, uploads an image, publishes a post once, then
loses the platform's answer and checks that nothing is sent twice. It goes
on through webhooks, the inbox, analytics, an article and an ad account's
ceiling. Each prints one line per check and ends with "all checks passed".

`packages/peal-server/scripts/key.ts` makes a synthetic owner and an API
key, for the command line or an MCP client:

```sh
bun packages/peal-server/scripts/key.ts http://localhost:8787 .local/peal.env
set -a; . ./.local/peal.env; set +a
bun packages/peal-cli/src/bin.ts --help
```

## Database and generated files

The local entry needs no database. On a stage, the server applies its
migrations when it starts. After changing a store's tables
(`src/<Model>/schema.ts`):

```sh
bun nx run peal-server:db:generate    # drizzle/ and src/Migrations.generated.ts
bun nx run peal-server:auth:generate  # Better Auth's tables, after changing its options
```

After changing the contract, the MCP tools or the command line:

```sh
bun nx run-many -t generate -p peal-contract,peal-sdk,peal-mcp,peal-cli
```

This writes the public API's OpenAPI document, the SDK generated from it,
the MCP tools' list and the command line's help. Each package's tests fail
while its files are stale.

## Docs, site, blog and emails

```sh
bun nx run peal-docs:dev     # http://localhost:4322
bun nx run peal-site:dev     # http://localhost:4321
bun nx run peal-emails:dev   # http://localhost:4325
bun nx run peal-blog:dev     # http://localhost:4324, needs the development stack
```

The docs and the site build without configuration. Their optional
build-time variables (`SITE_*` and `DOCS_*`: public origins, links between
the site, the docs and the app, PostHog, the docs' assistant) are listed
under "Site and docs" on the docs'
[environment variables](../packages/peal-docs/docs/peal-api/self-hosting/environment-variables.mdx)
page.

`peal-blog:dev` makes the blog's database and bucket on the development
stack first, then serves the blog and EmDash's admin at
<http://localhost:4324/_emdash/admin>. `bun nx run peal-blog:smoke` checks
its production build under `/blog`.

## Settings

The docs'
[environment variables](../packages/peal-docs/docs/peal-api/self-hosting/environment-variables.mdx)
page lists every variable the server, the stacks, the web app and the
command line read. In development, these are the ones you may want:

| Variable                      | Default                        | What it does                                                 |
| ----------------------------- | ------------------------------ | ------------------------------------------------------------ |
| `PORT`                        | `8787`                         | The local entry's port                                       |
| `PUBLIC_URL`                  | `http://localhost:8787`        | The origin people open Peal at: the web app's, beside it     |
| `TRUSTED_ORIGINS`             | none                           | More origins allowed to send signed-in requests and uploads  |
| `SMTP_URL`, `RESEND_API_KEY`  | unset: mail kept in memory     | Where the emails go                                          |
| `STRIPE_SECRET_KEY`           | unset: no billing, no limits   | Turns billing on; the local entry's provider stays in memory |
| `PEAL_TEST_ROUTES`            | `off`                          | `on` opens the routes the scripts drive the fakes with       |
| `SHORT_LINKS_TEST_ROUTES`     | `off`                          | `on` lets `drive` create links as publishing would           |
| `PEAL_API_URL`                | `http://localhost:8787`        | Where the web app reaches the server                         |
| `PEAL_URL`, `PEAL_API_KEY`    | `http://localhost:8787`, unset | Where the command line goes, and the key it sends            |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset                          | Exports logs, metrics and traces to a collector you run      |

## Checks

```sh
bun run fix         # formats, and applies the lint fixes it can
bun run check       # generated types, bun fmt, oxlint
bun run typecheck   # tsrs --noEmit --fast (TypeScript 7 in Rust, patched with @effect/tsgo)
bun run test
bun run test:tear   # concurrent Effect model tests (*.tear.ts) via @anomaly/tear
bun run build
```

To check one package while you work, run its own targets, such as
`bun nx run-many -t typecheck,test -p peal-server`.

Typechecks for Effect packages and `peal-n8n:e2e` (while TypeScript 6
packages `peal-sdk` and `peal-n8n` stay on `tsc`, and zero-Effect packages
use `bun check --no-script`) and Oxlint's type-aware rules both run on
`tsrs`, the Rust TypeScript 7 compiler patched by `@effect/tsgo` with
Effect's diagnostics built in. Every lint command runs it as
`effect-tsgo --tsrs-lint oxlint`.
The unified `oxlint.config.ts` covers the whole repository in one pass:
Effect's `strict` preset, opt-in `effecttsgo/*` rules, `effect/*` and
`effect-ui/*` rules from `devinjameson/effect-traits`, `anti-slop/*` rules,
and Ultracite rules for non-Effect packages. To lint one package, run
`bunx effect-tsgo --tsrs-lint oxlint packages/peal-server`.

The server's store suites start a Postgres container for the run and remove
it at the end (`PEAL_TEST_DATABASE_URL` names another; never the development
stack's database), and its billing suites start stripe-mock. Without Docker
they are skipped, and say why. The slow proofs run with `PEAL_PROVE_SLOW=1`
only, as CI's nightly run does.

Install [`hk`](https://hk.jdx.dev) (`brew install hk` or `mise use hk`) to
run the checks from git hooks: `bun install` then runs `hk install`, so
`pre-commit` formats and lints the staged files and `pre-push` runs CI's
format, lint, typecheck and unit checks on what the branch changed
([`hk.pkl`](../hk.pkl)).

On pull requests, CI runs only the checks the diff can reach
(`scripts/ci-plan.ts`). A change to the root toolchain, workflow or
configuration files (`package.json`, `bun.lock`, `bunfig.toml`,
`.bun-version`, `.bun-canary-version`, `nx.json`, `tsconfig*.json`,
`oxlint*.ts`, `oxfmt*.ts`, `hk.pkl`, `scripts/*`, `.github/*`) runs the full
suite. So does the merge queue, on the commit that lands, before anything
reaches `main`.

## End-to-end tests

```sh
bun nx run peal-e2e:e2e
```

`packages/peal-e2e` drives Peal in Chromium: a new member's first steps
(signing up through the emailed link, creating a workspace, writing a draft,
scheduling it, finding it on the calendar, inviting a second member,
switching to French) and one journey per screen beside them, from the
composer and the media library to the inbox and the staff console.

Each run builds the web app and the site, then starts the server's local
entry and the web app's production build on free ports, so it needs no
database. It does need:

- Docker, for the Mailpit it sends its emails to, unless `SMTP_URL` and
  `MAILPIT_URL` name one.
- `ffprobe` (from FFmpeg), for the videos it uploads.
- Chromium. If it is missing, install it with
  `packages/peal-e2e/node_modules/.bin/e2e-web install chromium`.

The report, and a trace and screenshots of each failed test, are in
`packages/peal-e2e/.e2e/`, with the server's and the web app's output in
`.e2e/logs/app.log`. CI runs the same tests in its `e2e` job.

## Production builds

`bun run build` writes `packages/peal-docs/dist`, `packages/peal-site/dist`
and the web app's `packages/peal-web/dist/{client,server}`. To run the web
app from its build:

```sh
PORT=3001 PEAL_API_URL=http://localhost:8787 node packages/peal-web/src/server.ts
```

It listens on `HOSTNAME`, `0.0.0.0` by default. In a container, where Docker
sets `HOSTNAME` to the container id, set `HOSTNAME=0.0.0.0`.

The `peal-api`, `peal-runner` and `peal-web` images are built by a stack
([`packages/peal-stacks/tooling/app-images`](../packages/peal-stacks/tooling/app-images)):
`bun nx run peal-stacks-app-images:build-local` builds them on your machine.
Self-hosters run the published ones with Docker Compose
(`packages/peal-stacks/tooling/compose/docker-compose.yml`), as the docs'
[self-hosting](https://docs.peal.social/peal-api/self-hosting) pages
explain.

## For maintainers

How Peal's own servers are set up, deployed, backed up and monitored is in
[`packages/peal-stacks/README.md`](../packages/peal-stacks/README.md).

### Titles and release notes

Pull requests merge through the merge queue and are squash-merged, so the
title becomes the commit on `main`. The types are `feat:`, `fix:`, `perf:`,
`security:`, `docs:`, `test:`, `style:`, `refactor:` and `chore:`, with a
scope where it helps (`fix(sdk): …`, `test(stacks): …`) and a `!` for a
breaking change (`feat(sdk)!: …`).

Each production release lists on GitHub the titles of `feat` (Features),
`fix` (Fixes), `perf` (Performance) and `security`, or any type with the
scope `security` (Security), linked to their pull requests. The other types
stay out of the notes, and so does a pull request labelled `no-changelog`.
A title is public: write it for the people who use Peal, with no personal
data (names, email addresses, accounts) and no internal codes. A
work-package code at its end, such as `(U4)`, is dropped from the notes.

### Changelog entries

What a release brings to the people who use Peal goes in a changelog entry,
written by hand in a pull request before the release. An entry is one
Markdown file per language:
`packages/peal-site/src/content/changelog/en/<YYYY-MM-DD>-<slug>.md` and the
same name under `fr/`. Each has a `title`, a `date`, a one-sentence
`summary` and an optional `image` (a path under `public/`, such as
`/changelog/inbox.png`). The English one may have a `post`, which Peal's own
accounts publish when the release ships, followed by the entry's link
(`https://peal.social/changelog#<slug>`).

`nx run peal-site:test` refuses an entry without its other language, an
image the site does not serve, and a post that a platform taking text alone
would find too long with its link. The entries a release ships open its
notes, and the site lists every entry at
[peal.social/changelog](https://peal.social/changelog), with an RSS feed.

```sh
bun packages/peal-site/scripts/changelog.ts merged   # pull requests merged since the last release
bun packages/peal-site/scripts/changelog.ts notes    # what the next release's notes would hold
```

### Dependencies

Dependencies are pinned to the exact latest release, and `bun.lock` is
committed with them. Dependabot (`.github/dependabot.yml`) opens grouped
pull requests each Monday for the Bun workspace, the workflows' actions, the
Dockerfiles and the compose files, three days after a release ships. An
image's major version comes in a pull request of its own.

Run the checks on its branch and push the follow-ups it cannot make:

- A Bun or Node image moves `.bun-version` or CI's `node-version` with it.
- A compose image moves CI's service image of the same name.
- TypeScript moves with `@effect/tsgo` (one group).
- Better Auth may need code changes.
- Alchemy's, distilled's and Effect's packages move together, in one
  group's pull request. A distilled package pinned to a pull request's build
  moves by hand.

Upgrade by hand what Dependabot is told to leave: Drizzle until 1.0 is npm's
`latest`, and the majors of Postgres (its data needs `pg_upgrade`) and Node
(kept on LTS). And what it does not read: CI's service images, actionlint
and zizmor, the Dockerfiles' `# syntax=` and ffmpeg images, pgBackRest's apt
pin, and the images the stacks pin in TypeScript.

### Deploying

A stack's deploy, after its plan, is the only thing that changes a server.
The sandbox gets a commit before production does:

```sh
cd packages/peal-stacks/stages/app
sh scripts/sandbox.sh plan
sh scripts/sandbox.sh deploy
```

A production deploy is the release: `scripts/production.sh` publishes the
GitHub release of the app, `vYYYY.MM.DD` (`.2` for a second that day), and
posts its changelog entries on Peal's own accounts through Peal's API.
[`runbooks/restore-database.md`](../packages/peal-stacks/stages/app/runbooks/restore-database.md)
says how to restore the database.
