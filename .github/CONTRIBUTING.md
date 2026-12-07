# Contributing to Peal

Thank you for helping. Peal is built in the open, and bug reports, platform
quirks, docs fixes and code are all welcome. This guide says how to propose a
change, the rules every change follows, and how to run Peal from source.

## Contents

- [Values](#values)
- [Before you start](#before-you-start)
- [Ground rules](#ground-rules)
- [Pull requests](#pull-requests)
- [Licence of contributions](#licence-of-contributions)
- [Architecture](#architecture)
- [Working with AI agents](#working-with-ai-agents)
- [Set up](#set-up) and the [development stack](#development-stack)
- [Develop](#develop): the local entry, a flow end to end, the App stack on
  your machine, the database, generated files, the docs and site
- [Settings](#settings)
- [Verify](#verify): checks, end-to-end tests
- [Build for production](#build-for-production) and [deploy](#deploy)

## Values

- **Be kind.** Assume good intent, explain rather than correct, and thank
  people for their time.
- **A person matters more than code.** No change, review or deadline is worth
  making someone feel small.
- **Ask in the right place.** Ideas go to
  [Feedback](https://github.com/peal-social/peal/discussions/categories/feedback),
  questions to [Q&A](https://github.com/peal-social/peal/discussions/categories/q-a),
  bugs to [issues](https://github.com/peal-social/peal/issues), and a chat to
  [Discord](https://discord.gg/VBZ5pPT9ss).

## Before you start

- **Help and questions** go to
  [Q&A](https://github.com/peal-social/peal/discussions/categories/q-a), or to
  the [issues](https://github.com/peal-social/peal/issues/new/choose)'
  **Self-hosting help** form for running Peal yourself.
- **Security issues** go to [security@peal.social](mailto:security@peal.social),
  never to a public issue: see [SECURITY.md](../SECURITY.md).
- **Bugs** start as an
  [issue](https://github.com/peal-social/peal/issues/new/choose), **ideas** in
  [Feedback](https://github.com/peal-social/peal/discussions/categories/feedback),
  where others can upvote them. Search first, and add what you know to an
  existing one rather than open a second. An idea we decide to build gets an
  issue on the [roadmap](https://github.com/orgs/peal-social/projects/1),
  which links back to its discussion.
- **Small fixes** (a typo, a broken link, a clear bug with a test) can go
  straight to a pull request.
- **Larger changes** (a new platform, a new API operation, a change to the
  data model or to how posts are published) start with an issue, so we agree on
  the shape before you spend time on the code. Issues labelled
  [`good first issue`](https://github.com/peal-social/peal/labels/good%20first%20issue)
  and [`help wanted`](https://github.com/peal-social/peal/labels/help%20wanted)
  are ready to pick up: say so in the issue, so nobody else starts the same.

## Ground rules

[AGENTS.md](../AGENTS.md) holds the rules that apply everywhere (with
[`packages/peal-web/AGENTS.md`](../packages/peal-web/AGENTS.md) for the web
app), and automated lints and invariant tests enforce the rest. The ones
contributors meet first:

- **Everything committed is public.** Use synthetic data in tests and
  fixtures. No secrets, tokens, real accounts or customer content in code,
  logs, screenshots or test artifacts.
- **Synthetic credentials never look real.** Write `sk_test_synthetic_…`,
  not a prefix followed by as many characters as a real key has: GitHub's push
  protection refuses a branch for one such value, even after it is removed.
- **No other products by name.** Do not name a competitor or another product
  in code, comments, docs, commits, pull requests or issues. Describe the
  behaviour instead.
- **The contract's document changes with it.** A change to
  `packages/peal-contract` regenerates its OpenAPI document in the same pull
  request (`bun nx run peal-contract:generate`): its tests fail while the
  document is stale.
- **The docs change with the code.** Docs pages exist in English and French
  (`packages/peal-docs/docs/` and `docs/fr/`): update both. Every setting a
  package reads is listed on the environment variables page, in both
  languages.
- **Dependencies are pinned** to the exact latest release, and `bun.lock`
  is committed with them. Dependabot
  (`.github/dependabot.yml`) opens grouped pull requests each Monday for the
  Bun workspace, the workflows' actions, the
  Dockerfiles and the compose files, a release three days after it ships;
  an image's major version comes in a pull request of its own. Run the
  checks on its branch and push the follow-ups it cannot make: a Bun or
  Node image moves `.bun-version` or CI's `node-version` with it, a compose
  image moves CI's service image of the same name, TypeScript moves with
  `@effect/tsgo` (one group), and Better Auth may need code changes.
  Alchemy's, distilled's and Effect's packages move together, in one
  group's pull request, whose follow-ups are pushed the same way; a
  distilled package pinned to a pull request's build moves by hand. Upgrade by hand what it is told to leave: Drizzle until 1.0 is npm's
  `latest`, and the majors of Postgres (its data needs `pg_upgrade`) and
  Node (kept on LTS). And what it does not read: CI's service images, actionlint and zizmor, the Dockerfiles'
  `# syntax=` and ffmpeg images, pgBackRest's apt pin, and the images the
  stacks pin in TypeScript.
- **Lint findings are fixed, not suppressed.** `bun run fix` applies what it
  can.
- **Tests come with the change.** A fix has a test that failed before it; a
  feature has tests for what it promises.

## Pull requests

1. Fork the repository and branch from `main`.
2. Make the change, with its tests and docs.
3. Run the checks CI runs ([Verify](#verify)): `bun run check`,
   `bun run typecheck`, `bun run test` and `bun run build`, and
   `nx run peal-e2e:e2e` when the change touches the pages the end-to-end tests
   visit.
4. Open the pull request against `main` from the template. Say what it
   changes and why, link the issue it closes (`Closes #123`), show what
   changed on screen, in both languages when the text changed, and keep the
   [legal notice](#licence-of-contributions).

Titles follow [Conventional Commits](https://www.conventionalcommits.org):
`feat:`, `fix:`, `perf:`, `security:`, `docs:`, `test:`, `style:`,
`refactor:`, `chore:`, with a scope where it helps (`fix(sdk): …`,
`test(stacks): …`) and a `!` for a breaking change (`feat(sdk)!: …`). Write
the title as what the change does, in plain words: "fix: keep a post's time
zone when it moves on the calendar". Pull requests are squash-merged, so the
title becomes the commit on `main`, and the release notes: each production
release lists the titles of `feat` (Features), `fix` (Fixes), `perf`
(Performance) and `security`, or any type with the scope `security`
(Security), linked to their pull requests, on GitHub. The other types stay
out of them, and so does a pull request labelled `no-changelog`. A title is
public release notes: write it for the people who use Peal, with no
personal data (names, email addresses, accounts) and no internal codes. A
work-package code at its end, such as `(U4)`, is dropped from the notes.

What a release brings to the people who use Peal goes in a changelog
entry, written by hand in a pull request before the release: one Markdown
file per language, `packages/peal-site/src/content/changelog/en/<YYYY-MM-DD>-<slug>.md`
and the same name under `fr/`, with a `title`, a `date`, a one-sentence
`summary`, an optional `image` (a path under `public/`, such as
`/changelog/inbox.png`) and, in English only, a `post` that Peal's own
accounts publish when the release ships, followed by the entry's link
(`https://peal.social/changelog#<slug>`). `nx run peal-site:test` refuses an
entry without its other language, an image the site does not serve, and a
post that any platform taking text alone (X, Bluesky…) would find too long
with its link. The entries a release ships open its notes, and the site lists every entry
at [peal.social/changelog](https://peal.social/changelog), with an RSS feed.
`bun packages/peal-site/scripts/changelog.ts merged` lists the pull
requests merged since the last release, to write an entry from.

A maintainer reviews each pull request, as
[CODEOWNERS](CODEOWNERS) says. It merges through the merge queue, which runs
CI again on the commit that lands, with every job whatever the change: a
pull request's run skips the jobs its change cannot reach, the queue's never
does.

## Licence of contributions

Peal is open source under the [Apache License 2.0](../LICENSE.md), with
[`packages/peal-n8n`](../packages/peal-n8n) under [MIT](../packages/peal-n8n/LICENSE.md). Peal, the copyright
holder named in the [`NOTICE`](../NOTICE), has to be able to ship your
contribution under that licence and to change the terms of future
releases. There is no contributor licence agreement to sign: instead, each
pull request carries a short legal notice, from the
[pull request template](PULL_REQUEST_TEMPLATE.md):

> I retain all rights, title and interest in and to my contributions, and by
> keeping this boilerplate intact I confirm that Peal can use, modify, copy,
> and redistribute my contributions, under Peal's choice of terms.

Keep it in the pull request's description. You keep the copyright of what you
wrote; Peal gets the right to distribute it. A pull request without it is not
merged. Maintainers may delete it from their own pull requests.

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
| [`peal-web`](../packages/peal-web)           | The web app: Effect UI (`effect/ui/*`), Vite 8, Node `src/server.ts`, Tiptap |
| [`peal-ui`](../packages/peal-ui)             | The design system: shadcn/ui's look on ui-sdk, Tailwind CSS v4, as sources   |
| [`peal-emails`](../packages/peal-emails)     | The emails the server sends, their words and previews, with React Email      |
| [`peal-cli`](../packages/peal-cli)           | The `peal` command line over the models' Apis                                |
| [`peal-docs`](../packages/peal-docs)         | The documentation, with the API reference from the contract's OpenAPI        |
| [`peal-site`](../packages/peal-site)         | The marketing site (Astro), with the legal pages                             |
| [`peal-docker`](../packages/peal-docker)     | Every image's Dockerfile, which the stacks build through Alchemy             |
| [`peal-e2e`](../packages/peal-e2e)           | End-to-end browser tests against the server and the web app's build          |
| [`peal-load`](../packages/peal-load)         | Load tests with k6, run by hand: the edge, the APIs and live reads           |
| [`peal-stacks`](../packages/peal-stacks)     | Peal's stacks on Alchemy, the development stack among them                   |

The data lives in Postgres, one schema per bounded context, with Drizzle;
media in any S3 API; and logs, metrics and traces go out over OpenTelemetry.
How the code is organised, and the rules it follows, are in
[AGENTS.md](../AGENTS.md),
[`packages/peal-web/AGENTS.md`](../packages/peal-web/AGENTS.md), and the
repository's lints and invariant tests (`scripts/repo-invariants.test.ts`).

## Working with AI agents

The repository is set up for coding agents: [AGENTS.md](../AGENTS.md) and
[`packages/peal-web/AGENTS.md`](../packages/peal-web/AGENTS.md) (each paired
with a `CLAUDE.md` shim) hold the concise rules that automated checks cannot
enforce. Core stack sources (Effect, Alchemy and distilled) are vendored as
read-only git subtrees under `.repos/vendor/` at their pinned release tags, and
`bun run references` clones the remaining fast-moving frameworks Peal uses
(Drizzle, Better Auth, ui-sdk and others) into `.local/references/` at the
installed versions: read them, not memory, before using an API.

You are responsible for every line you send, whoever wrote it: review it, run
the checks, and say in the pull request when an agent wrote a large part of it.

## Set up

You need Git, Bun (the version in [`.bun-version`](../.bun-version)), Node 26.13
or later, and Docker (Engine 28 or later).

```sh
bun install --frozen-lockfile
bun run references                  # clone framework sources into .local/references
bun nx run peal-stacks-dev:up       # start the development stack, wait until healthy
```

`bun install` also patches the workspace's TypeScript with Effect's language
service (`effect-tsgo patch`), which reports mistakes in Effect code, such as
an Effect that is never run, as type errors. `@effect/tsgo` ships a build for
each TypeScript version it supports: on a TypeScript it does not support,
`bun install` warns and `bun run typecheck` fails until the two are moved to
a supported pair. To see them in your editor, use
the workspace's TypeScript 7 rather than the editor's own. In VS Code or
Cursor, install the TypeScript 7 extension and pick **Use Workspace Version**
from the TypeScript version in the status bar, or add to `.vscode/settings.json`
what `bunx effect-tsgo setup --vscode` proposes: `"js/ts.experimental.useTsgo": true` and
`"js/ts.tsdk.path": "./node_modules/typescript/bin"`.

## Development stack

| Service                       | Address                                     | Credentials                                                       |
| ----------------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| Postgres 18                   | `postgres://peal:peal@127.0.0.1:15432/peal` | user, password and database `peal`                                |
| S3 API (SeaweedFS)            | <http://127.0.0.1:18333>                    | key `peal`, secret `peal-development-secret`, bucket `peal-media` |
| SeaweedFS file browser        | <http://127.0.0.1:18888>                    |                                                                   |
| SMTP (Mailpit)                | `127.0.0.1:11025`                           | any user and password                                             |
| Mailpit inbox                 | <http://127.0.0.1:18025>                    |                                                                   |
| Stripe API mock (stripe-mock) | <http://127.0.0.1:12111>                    | any key that starts with `sk_test_`                               |

It is an Alchemy stack on your Docker engine
([`packages/peal-stacks/dev`](../packages/peal-stacks/dev)), one per
machine. Every port listens on 127.0.0.1 only. To change one, copy
`packages/peal-stacks/dev/.env.example` to `packages/peal-stacks/dev/.env`.

```sh
docker logs --follow peal-dev-postgres     # follow one service's logs
bun nx run peal-stacks-dev:down            # stop, keeping the data
docker volume rm peal-dev-postgres peal-dev-seaweedfs peal-dev-mailpit  # then delete the data
```

The apps you run from source listen on these ports:

| App               | Address                 | Command                      |
| ----------------- | ----------------------- | ---------------------------- |
| Server (API, MCP) | <http://localhost:8787> | `bun nx run peal-server:dev` |
| Web app           | <http://localhost:3001> | `bun nx run peal-web:dev`    |
| Marketing site    | <http://localhost:4321> | `bun nx run peal-site:dev`   |
| Docs              | <http://localhost:4322> | `bun nx run peal-docs:dev`   |
| Blog              | <http://localhost:4324> | `bun nx run peal-blog:dev`   |
| Emails' previews  | <http://localhost:4325> | `bun nx run peal-emails:dev` |

## Develop

The server (`packages/peal-server`) hosts the domain models under
[`packages/peal-domain`](../packages/peal-domain) on Effect Cluster and
Alchemy.

### The local entry

```sh
bun nx run peal-server:dev   # bun src/Dev.ts, http://localhost:8787
```

It runs every model, Better Auth and the scheduled jobs in one Bun process,
in memory: no database, no Docker, nothing kept when it stops. Social
platforms, the inbox, websites, metrics, ad networks and webhook receivers
are fakes. Email confirmation is off, and mail stays in memory unless
`SMTP_URL` (the stack's Mailpit is `smtp://127.0.0.1:11025`) or
`RESEND_API_KEY` is set. `PORT` changes the port, and
`OTEL_EXPORTER_OTLP_ENDPOINT` sends its telemetry to any OpenTelemetry
collector you run.

Run the web app beside it:

```sh
PUBLIC_URL=http://localhost:3001 bun nx run peal-server:dev
bun nx run peal-web:dev      # http://localhost:3001, French under /fr
```

The web app forwards `/api/*` and the OAuth discovery documents to
`PEAL_API_URL` (`http://localhost:8787` by default). `PUBLIC_URL` makes the
server trust the web app's origin and put it in the emails' links. Open it
on `localhost`.

### Check a flow end to end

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

### The App stack on your machine

To run the server as it runs on a server (Postgres, two runners, the Api
service and the crons on Docker swarm; with `PEAL_TELEMETRY_OTLP_ENDPOINT`
set, a collector that sends their telemetry there), deploy this
checkout's own stage:

```sh
docker swarm init                     # once
bun nx run peal-stacks-app:deploy     # prints the Api's url
bun nx run peal-server:flow -- <url>
bun nx run peal-stacks-app:destroy    # before you delete the checkout
```

The stage is named after the checkout and has its own Mailpit, S3 store and
payment mock. [`DEPLOYMENT.md`](../packages/peal-stacks/DEPLOYMENT.md) says
more.

### Database

The local entry needs none. On a stage, the server applies its migrations
when it starts. After changing a store's tables (`src/<Model>/schema.ts`):

```sh
bun nx run peal-server:db:generate    # drizzle/ and src/Migrations.generated.ts
bun nx run peal-server:auth:generate  # Better Auth's tables, after changing its options
```

### Generated files

```sh
bun nx run-many -t generate -p peal-contract,peal-sdk,peal-mcp,peal-cli
```

This writes the public API's OpenAPI document, the SDK generated from it,
the MCP tools' list and the command line's help. Each package's tests fail
while its files are stale.

### Docs and marketing site

```sh
bun nx run peal-docs:dev   # http://localhost:4322
bun nx run peal-site:dev   # http://localhost:4321
```

Both build without configuration. Optional build-time variables, read from the
environment:

- `DOCS_SITE_URL` and `SITE_URL`: the public origins, for absolute and
  canonical links.
- `SITE_DOCS_URL`: links the marketing site to the docs.
- `SITE_APP_URL`: links the marketing site to the web app: Log in, Get
  started, and the pages to cancel a contract and to withdraw from one.
- `SITE_DISCORD_URL`: the Discord server's invitation, which the marketing
  site's header and footer link to.
- `SITE_POSTHOG_KEY` and `SITE_POSTHOG_HOST`, `DOCS_POSTHOG_KEY` and
  `DOCS_POSTHOG_HOST`: measure the site and the docs with PostHog, and ask
  each visitor in the consent notice; `*_POSTHOG_COOKIE_DOMAIN` shares the
  answer between them, `*_POSTHOG_ENVIRONMENT` names the events'
  environment, and `DOCS_PRIVACY_URL` is the policy the docs' notice links
  to. The docs' environment variables page says more.
- `DOCS_APP_URL`: the web app's origin, which the docs' sidebar links to
  with an **Open Peal** button.
- `DOCS_ASSISTANT_MODEL`: turns on the docs' assistant with this Anthropic
  model, such as `claude-haiku-5-5`. The docs then build as a Node server
  (`node dist/server/entry.mjs`, on `HOST` and `PORT`) instead of static
  files, and read the key from `DOCS_ANTHROPIC_API_KEY` with each question.
- `DOCS_TURNSTILE_SITE_KEY`: a Turnstile check before each question, whose
  secret the server reads from `TURNSTILE_SECRET_KEY`.

## Settings

The docs' [environment variables](../packages/peal-docs/docs/self-hosting/environment-variables.mdx)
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
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset                          | Exports logs, metrics and traces                             |

## Verify

Install [`hk`](https://hk.jdx.dev) (`brew install hk` or `mise use hk`) once:
`bun install` runs `hk install` automatically via [`hk.pkl`](../hk.pkl) so
`pre-commit` formats and lints staged files and `pre-push` runs CI's
diff-selected format, lint, typecheck and unit checks locally in seconds.

```sh
bun run check       # generated types, bun fmt, oxlint, then Fallow against its baselines
bun run typecheck
bun run test        # needs Docker: the server's store and billing suites start their own containers
bun run build
```

On pull requests, CI runs only the checks reachable from the diff
(`scripts/ci-plan.ts`); the full suite always runs in the merge queue before
anything reaches `main`. Any change to root toolchain/workflow/config files
(`package.json`, `bun.lock`, `bunfig.toml`, `.bun-version`, `.bun-canary-version`,
`nx.json`, `tsconfig*.json`, `oxlint*.ts`, `oxfmt*.ts`, `.fallowrc.jsonc`,
`fallow-baselines/**`, `fallow-plugins/**`, `rule-packs/**`, `hk.pkl`, `scripts/*`, `.github/*`) reruns the full
suite on pull requests too.

The server's store suites start a Postgres container for the run and
remove it at the end (`PEAL_TEST_DATABASE_URL` names another; never the
stack's database), and its billing suites start stripe-mock. Without
Docker they are skipped, and say why. The slow proofs run with
`PEAL_PROVE_SLOW=1` only, as CI's nightly run does. To check one package
while you work, run its own targets, such as
`bun nx run-many -t typecheck,test -p peal-server`.

### Fallow

[Fallow](https://fallow.tools/docs) runs in `bun run check`, in CI and before
each push. It fails on:

- unused files, exports, types, class members and dependencies, unlisted or
  unresolved imports, and import cycles;
- an import that crosses a package boundary. `boundaries` in
  `.fallowrc.jsonc` says which package may import which, and one domain
  context may not import another;
- a call or import that a rule pack in `rule-packs/` bans: platform globals
  and the libraries Effect replaces (`effect.jsonc`), IO in the domain
  (`domain.jsonc`), Drizzle, Better Auth and platform calls outside their
  Alchemy and distilled adapters (`alchemy.jsonc`), React and raw browser
  storage in the web app (`web.jsonc`), and `eval` or raw HTML anywhere
  (`repository.jsonc`). Each finding names what to use instead;
- duplicated code, and functions or files over the complexity limits.

What was there before these rules is kept in `fallow-baselines/`: dead code
and rule findings, duplication, and complexity per function. Only new
findings fail.

- Fixed something the baseline lists? `bun run check` fails on the stale
  entry. Run `bun run fallow:prune` and commit the smaller baseline.
- Never re-save a baseline, or add an ignore or a `fallow-ignore` comment,
  to get a new finding through. Fix the code. If a tool loads a file by
  convention, add it to `.fallowrc.jsonc` or a plugin in `fallow-plugins/`.
- On pull requests, `fallow audit` also checks the change itself. It fails
  on new findings in the files you touched, on a function you made more
  complex, on a file you added that no test imports, on a new dependency,
  and on anything that loosens `.fallowrc.jsonc`. When the change needs a
  dependency or a looser config on purpose, the owner adds the
  `fallow-accepted` label and re-runs the checks job. Run
  `bun run fallow:audit` to see the same result locally.
- `fallow security` checks the lines you changed for injection, SSRF,
  secrets and the like. Its findings are candidates: check each one.
- `bun run fallow` prints the full report.

### End-to-end tests

`packages/peal-e2e` drives Peal in Chromium: a new member's first steps
(signing up through the emailed link, creating a workspace, writing a
draft, scheduling it, finding it on the calendar, taking it back to edit
and schedule again, cancelling it, giving a YouTube draft the options it
asks for, inviting a second member, switching to French, signing out and
in again, the second member joining), and one journey per screen beside
them: the composer, tags, queues, the CSV import, the media library,
review and connect links, the staff console, the inbox, blogs, the agent,
sessions, two-step verification, and the measurement of the app and the
site. Each run builds the web app and the site, then starts the server's
local entry (every model in memory, with the fakes in place of the
platforms, the payment provider and the bucket) and the web app's
production build on free ports, so it needs no database:

```sh
bun nx run peal-e2e:e2e
```

It sends its emails to a Mailpit it starts in Docker, unless `SMTP_URL`
and `MAILPIT_URL` name one, and needs `ffprobe` (from FFmpeg) for the
videos it uploads. If Chromium is missing, install it with
`packages/peal-e2e/node_modules/.bin/e2e-web install chromium`. The
report, and a trace and screenshots of each failed test, are in
`packages/peal-e2e/.e2e/`, with the server's and the web app's output in
`.e2e/logs/app.log`. CI runs the same tests in its `e2e` job, beside the
other checks.

## Build for production

`bun run build` writes `packages/peal-docs/dist`, `packages/peal-site/dist`
and the web app's `packages/peal-web/dist/{client,server}`.

To run the web app from its build:

```sh
PORT=3001 PEAL_API_URL=http://localhost:8787 node packages/peal-web/src/server.ts
```

It listens on `HOSTNAME`, `0.0.0.0` by default. In a container, where Docker
sets `HOSTNAME` to the container id, set `HOSTNAME=0.0.0.0`.

The server runs as the App stack's Api service and the cluster's runners,
whose images the stack builds itself
([`packages/peal-stacks/app`](../packages/peal-stacks/app)).
The other production images build from the repository root:
`build-web-image` (the Effect UI SSR server and Vite assets on Node, as the
`node` user, on port 3001), `build-static-image` (the marketing site and the
docs, served by nginx on ports 8080 and 8081; pass their build-time variables
with `--build-arg`), `build-blog-image` (Peal's blog on Node, as the `node`
user, on port 4324; pass `BLOG_SITE_URL` with `--build-arg`) and
`build-postgres-image` (Postgres 18 with pgBackRest), each a target of
`peal-docker`.

The blog (`packages/peal-blog`, EmDash on Astro) runs against the stack's
Postgres and SeaweedFS: `bun nx run peal-blog:dev` makes its database and
bucket first, then serves the blog and EmDash's admin at
<http://localhost:4324/_emdash/admin>. `bun nx run peal-blog:smoke` checks
its production build under `/blog`.

## Deploy

Peal's production server runs the App stack's `production` stage
([`packages/peal-stacks/app`](../packages/peal-stacks/app)): Postgres with
pgBackRest and its backups' scheduler, the Api and the cluster's runners,
the web app, the site and docs, the blog, and the collector that sends
telemetry to Axiom.

### Production, behind Cloudflare

Peal's own servers, production and the sandbox, each run on a server at a
European provider and are reachable only through a Cloudflare Tunnel: no
inbound port, SSH included.
Cloudflare Access guards SSH, the admin and the whole sandbox; their
telemetry goes to Axiom, whose monitors alert a Telegram chat and a Slack
channel per environment; Postgres is backed up to R2. The Uptime stack,
on the sandbox's server, checks their public endpoints from outside with
Gatus and serves the public status page, [status.peal.social](https://status.peal.social).
The stacks in [`packages/peal-stacks`](../packages/peal-stacks)
set the servers up and deploy a commit: the App stack builds the images on
the operator's machine, sends them over SSH, and starts the new server,
which migrates the database. Each production deploy
publishes a GitHub release of the app, `vYYYY.MM.DD` (`.2` for a second
that day), with the operator's `gh`, and posts its changelog entries on
Peal's own accounts through Peal's API (`app/scripts/production.sh`).
`bun packages/peal-site/scripts/changelog.ts notes` shows what the next one
would hold.

```sh
cd packages/peal-stacks/app
sh scripts/sandbox.sh plan
sh scripts/sandbox.sh deploy
```

[`DEPLOYMENT.md`](../packages/peal-stacks/DEPLOYMENT.md) says what runs
where, and
[`runbooks/restore-database.md`](../packages/peal-stacks/app/runbooks/restore-database.md)
how to restore the database.

### Self-hosting

A self-hoster deploys a stage of the App stack with
`PEAL_STAGE_KIND=self-host` to their own Docker swarm, from their machine
over SSH, with Caddy in front of the web app and a Let's Encrypt certificate
for their domain. From `packages/peal-stacks/app`, `alchemy plan --stage
<stage>` then `alchemy deploy --stage <stage>`. The docs' self-hosting page
explains each setting.
