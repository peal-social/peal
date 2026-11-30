# The domain models

Peal's contexts remodelled with [`@alchemy.run/domain`](https://alchemy.run/domain), one model each, the packages Peal builds on them (the public API's contract, a server, an MCP server and a command line) and the stacks that run them. They replace Peal's former server, contract and command line, which `main` still holds until the migration is done. Seven models are hosted by the server: short links, audit logs, access, billing, social accounts, media and publishing. Nine more are written with their stories and not hosted yet: inbox, analytics, ads, articles, webhooks, notifications, legal, assistant and agent.

They follow Alchemy's and Effect's conventions, not Peal's: one `<Noun>.<kind>.ts` file per building block, one id per `<Noun>.id.ts` file, a command file holding its events and rejections, schemas named like their types. The root lint and format checks skip their folders (`alchemyPackages` in the root `oxfmt.config.ts`). Typecheck uses the repository's `tsconfig.base.json`, with Effect's language service.

## Packages

Each is an Nx project and a member of the root workspace.

| Folder | Package | What it is |
| --- | --- | --- |
| `packages/peal-domain/shared/` | `peal-domain-shared` | What more than one model names: the ids (`Workspace.id.ts`, `SocialAccount.id.ts`, `MediaAsset.id.ts`, `Post.id.ts`, `PostTarget.id.ts`, `User.id.ts`), the calendar day, who is asking (`Actor.ts`, `Credential.ts`, `CurrentActor.context.ts`), the roles (`Role.ts`) and how each model grants its permissions to them (`Grants.ts`), the session and audit middlewares, the shared rejections and the permission guards. |
| `packages/peal-domain/short-links/` | `peal-domain-short-links` | The short links model and its stories. Hosted. |
| `packages/peal-domain/audit-logs/` | `peal-domain-audit-logs` | The audit logs model and its stories: each workspace's record of the commands its members sent, kept 90 days. Hosted. |
| `packages/peal-domain/access/` | `peal-domain-access` | The access model: workspaces with their name and slug, their members and roles, invitations, two-step required or not, and API keys, issued once and revoked at once. Hosted: the server's session reads it on every request. Partner accounts, closing an account and erasing a workspace are not built yet. |
| `packages/peal-domain/billing/` | `peal-domain-billing` | The billing model: customers and their subscriptions as the payment provider reports them, the usage each workspace claims per month against the rate card, the places a customer's social accounts hold, spend caps, the threshold before a first payment, and the reports sent to the provider. Hosted, with the payment provider in memory. |
| `packages/peal-domain/social-accounts/` | `peal-domain-social-accounts` | The social accounts model: a connected social account's life from sign-in to removal, the facts of its tokens (renewed, rejected, expired), the choice after a sign-in, connect links and moves between workspaces. Never a token itself. Hosted, with a fake platform only. |
| `packages/peal-domain/media/` | `peal-domain-media` | The media model: an upload from declared to ready, rejected or expired, each workspace's storage, holds by the posts that use a file, and deletion. Hosted, on S3 or in memory. |
| `packages/peal-domain/publishing/` | `peal-domain-publishing` | The publishing model: posts and their targets, scheduling by instant or wall clock, approvals and reviews, queues, sets, signatures, saved replies, tags, follow-ups, feeds, recycling, imports, and sending each part once through a saga that never sends twice. It also holds the text rules clients count with (`Rules/PostText`, with `TargetOptions` and `XLinks`), which the site and the docs read. Hosted. |
| `packages/peal-domain/inbox/` | `peal-domain-inbox` | The inbox model: comments under the posts Peal published, the replies a workspace sends to them, and the rules that answer by themselves. Not hosted yet. |
| `packages/peal-domain/analytics/` | `peal-domain-analytics` | The analytics model: the posts and social accounts Peal follows after they go live, when each is read next, and what each read found. Not hosted yet. |
| `packages/peal-domain/ads/` | `peal-domain-ads` | The ads model: ad accounts, the monthly ceiling an owner allows each to spend, and boosts of published posts placed once. Not hosted yet. |
| `packages/peal-domain/articles/` | `peal-domain-articles` | The articles model: long-form pieces for a workspace's connected websites, scheduled, sent once, then updated or unpublished there. Not hosted yet. |
| `packages/peal-domain/webhooks/` | `peal-domain-webhooks` | The webhooks model: endpoints a workspace registers, the events they hear, and their signed deliveries. Not hosted yet. |
| `packages/peal-domain/notifications/` | `peal-domain-notifications` | The notifications model: what each member is told in the app and by email, their choices, the weekly digest and the welcome. Not hosted yet. |
| `packages/peal-domain/legal/` | `peal-domain-legal` | The legal model: what French law has a host keep to identify whoever contributed content, its two-stage purge, and the record of each answer to an authority's request. Not hosted yet. |
| `packages/peal-domain/assistant/` | `peal-domain-assistant` | The writing assistant's model: the quota on each request to a language model, the providers a workspace connects with its own keys, and its video and slideshow generations. Not hosted yet. |
| `packages/peal-domain/agent/` | `peal-domain-agent` | The web app's agent: each person's conversations and the messages they send, their saved skills, and the approvals a conversation asks for before a change is made. Not hosted yet. |
| `packages/peal-contract/` | `peal-contract` | The public HTTP API: its groups, their request, response and error schemas, and its OpenAPI document (`out/openapi.json`). Apache-2.0 like the rest, with its own `LICENSE`, as the SDKs will be generated from it. It also carries, unchanged, the former contract's plain value modules that the site, the docs and peal-ui read (`peal-contract/rate-card`, `billing-plans`, `data-processing`, `docs-link`, `platform`, `media-content-type`, `ad-network`), imported by path. |
| `packages/peal-server/` | `peal-server` | Hosts the seven hosted models: the platform, the Drizzle stores and their migrations, Better Auth and the session over it, the session and audit implementations, the adapters of the models' ports (the bucket, the probe, the fake platform, the mailer, product analytics), the public API's handlers, the redirect, the staff routes, the Domain protocol the CLI speaks, `/mcp`, a local entry, and the runtime classes the App stack deploys (`src/Docker/`). |
| `packages/peal-ai/` | `peal-ai` | The AI processes, on `@alchemy.run/ai`. For now only a test that runs a process in memory, which proves the package built in `vendor/alchemy-ai` installs and works. |
| `packages/peal-mcp/` | `peal-mcp` | The MCP tools of the models' Apis, with its own lists of what an agent gets (`out/tools.json`). |
| `packages/peal-cli/` | `peal-cli` | The `peal` command, `login` and `logout` and one subcommand per domain, with its own lists of what a person gets (`out/help.txt`). Its bin is `peal`. |
| `packages/peal-stacks/app/` | `peal-stacks-app` | The App stack: the server on Docker, with its Postgres, the cluster's runners, the Api service and the telemetry stack, on a developer's machine or on one of Peal's servers. |
| `packages/peal-stacks/account/` | `peal-stacks-account` | The Account stack: what Peal's Cloudflare account shares, both zones, their rules, Access's policies and Email Routing. Applied (stage `peal`). |
| `packages/peal-stacks/environment/` | `peal-stacks-environment` | The Environment stack, a stage each for the sandbox and production: the tunnel and its routes, the host names, Access applications, R2 buckets and their keys. Applied (`sandbox`, `production`). |
| `packages/peal-stacks/providers/` | `peal-stacks-providers` | Alchemy providers of Peal's own for Grafana, PostHog and Resend, each over its `@distilled.cloud` SDK. |
| `packages/peal-stacks/servers/` | `peal-stacks-servers` | The Servers stack: Peal's dedicated servers at the hosting company, looked up and never created, with their tags and reverse DNS. |

Each package exports its sources by path (`peal-domain-shared/Workspace.id`), and depends on the others with `workspace:*`.

Alchemy's packages and the `@distilled.cloud` SDKs follow the newest build of each one's `main`, installed from their preview registries and pinned by commit (`https://pkg.alchemy.run/@alchemy.run/domain/<commit>`, `https://pkg.distilled.cloud/@distilled.cloud/<name>/<commit>`), the same commit for every package of one registry. `bun scripts/upstream-builds.ts --check` says whether a newer build exists, and the daily workflow `.github/workflows/upstream-builds.yml` moves the pins in one pull request. `@alchemy.run/ai` and `@alchemy.run/pi` are not served by the registry yet: they are built from Alchemy's sources at the same commit into `vendor/alchemy-ai/` (`scripts/alchemy-ai-tarballs.ts`), and a package depends on them by path. Read Alchemy's documentation and distilled's SDKs in `.local/alchemy` and `.local/distilled`, kept at the pinned commits.

## The dependency rule

- A model depends on `peal-domain-shared`, `@alchemy.run/domain` and `effect`, and never on another model.
- What one model would need of another is a port declared in the model that needs it, and implemented in `peal-server` with the other model's Api. The short links model's `LinkStanding` is such a port.
- `peal-contract` depends on `peal-domain-shared` and `effect` only. Where the public API promises what a model also says (a page size, a range of days, the surfaces of an audit log), the contract declares its own value, and `peal-server`'s `test/Contract.test.ts` fails when the two part.
- `peal-mcp` and `peal-cli` depend on the hosted models and shared.
- `peal-server` depends on the models it hosts, the contract, MCP and shared. The tests that run the CLI against the whole server are its own (`test/Cli.test.ts`).
- `peal-site` and `peal-docs` read the publishing model's text rules (`peal-domain-publishing/Rules/PostText`), and nothing else of a model.
- `peal-stacks-app` depends on `peal-server`, whose `src/Docker/` classes it deploys, on `peal-stacks-environment` and `peal-stacks-servers`, whose outputs it reads on a server's stage, and on `peal-stacks-providers`. `peal-stacks-environment` reads `peal-stacks-account`'s outputs. No stack depends on a model.

## Names

A name means one thing inside its model, and never repeats the model's own name: the context already says it. Inside the short links model the word is "link" (`Link`, `CreateLink`, `DisableLink`, `LinkNotFound`), a counted follow of one is a click (`RecordClick`, `LinkClicked`, kept on a `ClickDay`), the workspace's choice is its `Settings` (`ChooseDefault`, the `Default` view), and a link's clicks are read with the `Clicks` view and the `List` query. "Visit" is left for the raw request the redirect answers, before it is known to count as a click (`CountedVisit.ts`). Inside the audit logs model one line of the log is an entry (`RecordEntry`, `EntryIndex`, `EntryLedger`, the `List` query), kept in a day's book, the `LogDay`. Commands are `<Verb><Noun>`. The Apis are named by who they serve: `MemberApi`, `StaffApi`, `InternalApi`. Where two models' names meet in one file of the server, the import says which (`MemberApi as ShortLinksApi`).

A connected social account (on a social network, a chat or a website) is a social account everywhere: the model is `SocialAccounts`, its shared id `SocialAccountId` (`shared/src/SocialAccount.id.ts`), a field that holds one `socialAccountId` (`socialAccountIds` for a list), and a type, port or sentence of another model says "social account" (`SocialAccount`, `SocialAccountSet`, `social_account.connected`). Inside the social accounts model itself the aggregate is `Account` and its field `accountId`, as the media model's are `Asset` and `assetId`; the audit logs name that field's target a `socialAccount`. "Account" alone is the login, Better Auth's; the payer is billing's `Customer`, never a "billing account"; an ad network's account is an ad account (`AdAccount`). The old word "channel" is left to a platform's own channels (Discord, Slack, Telegram, YouTube).

The surfaces take their names from these declarations: `peal short-links choose-default`, `peal short-links default get`, `peal short-links clicks get`, `peal short-links list`, `peal audit-logs list`, and the MCP tools `short-links_ChooseDefault_send`, `short-links_Default_get`, `short-links_Clicks_get`, `short-links_List_ask`, `audit-logs_List_ask`. An audit entry's `action` is its command as `<domain>.<command>` in camelCase (`shortLinks.chooseDefault`), looked up by the command itself, so two models may each have a `ChooseDefault`. The public API keeps names of its own: `/api/v1/links` and `/api/v1/audit-logs`, and the contract's schemas. The Postgres tables are `short_links.links`, `short_links.clicks` and `audit_logs.logs`.

## The audit logs

Today's `activity` context holds two things: the audit log and the API rate limit. Only the first is modelled here. The second belongs to a context of its own.

Every command a member sends is recorded at the domain boundary, by the `Audited` middleware (`shared/src/Audit.middleware.ts`, implemented in `peal-server/src/AuditLogs/AuditedLive.ts`). A member-facing command lists it after `Session`. Because every surface reaches a model through its Api, this one point covers the public API, the Domain protocol the CLI speaks, and MCP tool calls.

- **What an audit log holds.** The `action` (`shortLinks.chooseDefault`), the `actor` (`{ type, id }`, a `user` or an `apiKey`), the `targets` it acted on (`[{ type, id }]`, from the command's input by field name: `workspaceId` a `workspace`, `postId` a `post`, `code` a `link`), the `result` (`success` or `failure`) with its `reason` (the rejection's tag on a failure, null otherwise), the request's id, the time, and the surface it came through (`api`, `rpc` or `mcp`).
- **How the surface is set.** Each entry route of the server sets it in a header it controls, and replaces any value a client sent, so a caller cannot choose what the log says.
- **Reads** are not recorded, and neither is recording itself.
- **Refused before the domain.** A public request refused before it reaches the domain, such as a body that does not decode, is not recorded.
- **Staff commands** (turning a short link off and on) are not recorded here. They name a code, not a workspace, and today they go to the staff's own audit log.

## Replies

A command a person or an agent sends declares a `reply`, which its aggregate computes from its state after the events. The receipt carries it, so a caller never works the answer out from what it sent.

- `ChooseDefault` replies the default now in force: `{ byDefault }`. The public API's `PUT /api/v1/links/settings` answers from it.
- The staff's `DisableLink` and `EnableLink` reply the link as it now stands: `{ disabled, disabledAt }`.
- `CreateLink`, which publishing sends, replies the code of each destination, as it already did.
- The internal commands nobody reads the answer of, `RecordClick` and `RecordEntry`, declare none, and their receipt says only where they committed.

## Each surface owns what it exposes

- **Public HTTP API.** Hand-shaped in the contract's style, in `peal-contract`. It has a group per domain: `/api/v1/links` and `/api/v1/audit-logs`. Each group answers in its own response schemas, never the models' replies as they are, and its handlers (`peal-server/src/Public/`) call the models' Apis in process. Its OpenAPI document is what an SDK would be generated from.
- **MCP and CLI.** Built on the models' Apis with `toMcp` and `toCli`. Each keeps its own `expose` lists, in `peal-mcp/src/PealMcp.ts` and `peal-cli/src/Peal.ts`. Neither exposes the staff or internal Apis.
- **Staff routes.** The staff Api is served as `toHttpApi` publishes it, under `/staff/short-links`. It is an internal tool.

## Typecheck and test

From the repository root:

```sh
NX_PARALLEL=2 bun nx run-many -t typecheck,test -p 'peal-domain-*' 'peal-stacks-*' peal-contract peal-mcp peal-cli peal-server
```

`peal-stacks-*` includes the frozen Pulumi project's and Ansible's tests; the server's store suites and Ansible's start containers.

CI runs them with every other project's, in its `test` and `typecheck` jobs.

## The Postgres stores

Each model reads its query from a port it owns, `LinkIndex` in `short-links` and `EntryIndex` in `audit-logs`, which its projection writes. Each has two implementations: one in memory beside the port, for the stories and the local entry, and one on Postgres with Drizzle in `peal-server`, for the cluster.

- **Schema.** `peal-server/src/ShortLinks/schema.ts` and `src/AuditLogs/schema.ts` declare the tables with Drizzle, each model in a Postgres schema of its own (`short_links`, `audit_logs`), beside the store that queries them (`DrizzleLinkIndex.ts`, `DrizzleEntryIndex.ts`).
- **Queries.** The stores open their database with `Drizzle.Postgres` from `@alchemy.run/drizzle`, given an Effect of the redacted URL (`INDEX_DATABASE_URL`, else `CLUSTER_DATABASE_URL`). Each query is an Effect. The pool opens on the first query and closes with the store's Layer, so a process keeps one pool per store. A failed query is a defect, as the ports have no error.
- **Migrations.** After changing a schema, run `bun nx run peal-server:db:generate`: drizzle-kit writes a folder in `peal-server/drizzle/` with its SQL and snapshot, and `scripts/embed-migrations.ts` copies the SQL into `src/Migrations.generated.ts`, since the program on the cluster runs from a bundle without that folder. Review and commit all three. Every process applies the pending migrations before its stores start, with Drizzle's migrator, in one transaction holding an advisory lock: the two runners and the server's container start together, and each migration runs once. No table is created any other way.
- **Tests.** `peal-server/test/stores/` runs one suite per port against both implementations, so they cannot drift apart. The Postgres half uses `PEAL_TEST_DATABASE_URL` when set, and never `DATABASE_URL`, the development stack's database. Otherwise it starts one `postgres:17-alpine` container on a free local port and removes it, with its volume, when the run ends. Without Docker it is skipped, and the skipped suites say why. The same folder checks that three migrations started at once apply each file once, and that `Migrations.generated.ts` matches `drizzle/`.

## Run it locally

```sh
bun nx run peal-server:dev
```

This serves everything on http://localhost:8787, with the hosted models and Better Auth in memory, in one Bun process. Docker is not used, and nothing is kept when it stops. Email confirmation is off there, and mail is kept in memory unless `RESEND_API_KEY` or `SMTP_URL` is set (the development stack's Mailpit is `smtp://127.0.0.1:11025`).

Two scripts check the local entry end to end, each over HTTP only. Start it with the routes they need:

```sh
SHORT_LINKS_TEST_ROUTES=on PEAL_TEST_ROUTES=on STRIPE_SECRET_KEY=sk_test_synthetic bun nx run peal-server:dev
bun nx run peal-server:drive -- http://localhost:8787
bun nx run peal-server:flow -- http://localhost:8787
```

`drive` signs two people up, issues a key, creates links as publishing would (`POST /test/create`), follows them, reads the clicks and the audit logs, and turns a link off and on as staff when `PEAL_STAFF_COOKIE` holds a staff session's cookie. `flow` connects a social account on the fake platform, uploads an image, schedules a post with it, sees it published once, reads the month's usage, then does it again with the platform losing its answer, which must leave the target unconfirmed and send nothing twice. The made-up `STRIPE_SECRET_KEY` turns billing on so the usage counts; the payment provider itself is in memory.

## Who is asking

Every request is authenticated by the server's session (`peal-server/src/Auth/`), over Better Auth. Nothing reads an actor from a header.

- **A person** signs up and signs in through Better Auth's routes under `/api/auth/` (`POST /api/auth/sign-up/email`) and gets a session cookie. Their address must be confirmed first (`AUTH_REQUIRE_EMAIL_VERIFICATION`, on by default): the email's link opens a page that posts the token to `POST /api/auth/confirm-email`, and opening the link alone never acts. Google (`GOOGLE_SIGN_IN_*`) and one OpenID Connect provider (`PEAL_OIDC_*`) sign in beside the password once their settings are set; Turnstile (`TURNSTILE_SECRET_KEY`) guards sign-up, sign-in and password reset once set; `PEAL_SIGN_UP=invitation` lets in only the first account and people an invitation went to. A command sent with the cookie needs an `Origin` the server trusts: `PUBLIC_URL`, then `TRUSTED_ORIGINS`.
- **A workspace** is created by its first owner with the access model's `CreateWorkspace` (a name and a slug), over `/rpc/access`. Its owners and admins invite others by email (`Invite`); the invited person accepts with `POST /api/invitations/:id/accept` from the address it went to. A request names the workspace it acts in with the `peal-workspace` header.
- **An API key** is issued by a member with `POST /api/keys`, which shows its secret once. The key is sent as `Authorization: Bearer <key>` and acts only in its own workspace, with at most what its maker's role allows today. It is revoked the first time it is used after its maker leaves the workspace.
- **The command line and MCP clients** sign in with OAuth: an access token is sent as `Authorization: Bearer <token>`, with the permissions its scopes grant.

Membership, role, ban and two-step are read on every request. A revoked key stops at once.

`peal-server/scripts/key.ts` does the first three against a served server whose email confirmation is off: it signs a made-up owner up, creates their workspace and issues a key that reads and changes the short links and the audit logs. It writes `PEAL_URL`, `PEAL_WORKSPACE` and `PEAL_API_KEY` to the file you name, with mode 600, and never prints the key:

```sh
bun packages/peal-server/scripts/key.ts http://localhost:8787 .local/peal.env
```

## The command line

The `peal` command reads `PEAL_URL` (http://localhost:8787 by default). It sends `PEAL_API_KEY` when set, else the token `peal login` saved for that server:

```sh
set -a; . ./.local/peal.env; set +a
bun packages/peal-cli/src/bin.ts --help
bun packages/peal-cli/src/bin.ts short-links choose-default --workspace-id "$PEAL_WORKSPACE" --by-default true
bun packages/peal-cli/src/bin.ts audit-logs list
```

A command prints its receipt as JSON, with the reply in `reply`. A rejection is written to stderr as JSON, and the command exits with code 1. The subcommands are `short-links`, `audit-logs`, `billing`, `social-accounts`, `media` and `publishing`; the access model is not exposed on the command line yet.

`peal login` signs a terminal in without a key, with OAuth's device grant: it prints an address and a code to enter in the web app (`/device`), waits, and saves the tokens per server under `$PEAL_CONFIG_DIR`, else `$XDG_CONFIG_HOME/peal`, else `~/.config/peal`, mode 600. `peal logout` forgets them and revokes the refresh token. The web app's `/device` page is not built yet, so a sign-in cannot be completed in a browser today.

## MCP

The server answers MCP at `/mcp` (Streamable HTTP). An MCP client opens a session with `initialize`, and signs in as any other client: an API key or an OAuth access token as a bearer token. The server publishes OAuth's discovery documents under `/.well-known/`; clients may register themselves only when `MCP_DYNAMIC_REGISTRATION=true`, and pick the workspace a token acts in through `POST /api/oauth/workspace`. The web app's consent and workspace pages are not built yet. A command's tool answers its receipt, with the reply in `reply`. `peal-mcp/out/tools.json` lists the tools.

## Regenerate the generated files

```sh
bun nx run-many -t generate -p peal-contract,peal-mcp,peal-cli
```

This writes `peal-contract/out/openapi.json`, `peal-mcp/out/tools.json` and `peal-cli/out/help.txt`. Each package's tests fail while its file is stale.

## Deploy on a local Docker swarm

The App stack (`packages/peal-stacks/app`, [its guide](../peal-stacks/app/AGENTS.md)) deploys Postgres, two runners hosting the models, the Api service, the telemetry stack and, on a local stage, the development services (Mailpit, an S3 store, the payment provider's mock). Docker must be in swarm mode. Turn it on once:

```sh
docker swarm init
```

Deploy this checkout's own stage:

```sh
bun nx run peal-stacks-app:deploy
```

The stage is named after the checkout, so worktrees on one machine never share one. Its Api listens on a port derived from the stage's name, between 20000 and 29999; the deploy prints the Api's address as `url` and Grafana's as `grafana`. Check it end to end, with the `url` it printed:

```sh
bun nx run peal-server:drive -- <url>
bun nx run peal-server:flow -- <url>
```

Tear it down before deleting the checkout, since its state is in `packages/peal-stacks/app/.alchemy/`:

```sh
bun nx run peal-stacks-app:destroy
```

`destroy` leaves the swarm, which every local stage shares, and the images it built or pulled: list them with `docker images` and remove them with `docker rmi`.

The sandbox's and production's stages are deployed from the operator's machine with `alchemy deploy --stage sandbox` (then `production`), as the App stack's guide says; they read the Environment and Servers stacks' outputs and need `PEAL_TOKEN_KEYS`.

## Observability

The server exports traces, metrics and logs over OTLP to the collector `OTEL_EXPORTER_OTLP_ENDPOINT` names, as `peal-server` (`OTEL_SERVICE_NAME` overrides it), and nothing when it is unset (`peal-server/src/Telemetry.ts`). Peal's development stack runs that collector, with Tempo, Loki, Prometheus and Grafana behind it, and so does the App stack, whose Grafana provisions the dashboard below.

- **What is recorded.** The engine's own spans, one per building block (`Domain.send Settings.ChooseDefault`, `Domain.decide`, `Domain.view Default`, `Domain.policy LogDayExpiry`, `Domain.projection EntryLedger`…), each with its `domain.*` attributes, and nothing from a command's input. The metrics are `domain.commands` (Prometheus `domain_commands_total`), `domain.command.duration` (`domain_command_duration_*`, in milliseconds), `domain.events`, `domain.lag` (milliseconds), `domain.runs`, `domain.projection.batch_size` and `domain.queries`. Logs carry the trace and span id they came from.
- **What is never recorded.** A short link's redirect (`/l/{code}`) has no HTTP span: the span would hold the visitor's browser and address. No handler annotates a destination or anything of a visitor.
- **Try it locally.** Start the telemetry part of the development stack, then the local entry with the endpoint set:

```sh
bun nx run peal-docker:up
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14318 bun nx run peal-server:dev
```

- **The dashboard.** `peal-server/grafana/domain-models.json`: commands by outcome, command duration, events by type, policy and projection lag, projection batch size, and reactions and queries by outcome. In Grafana, open Dashboards, then New, then Import, and upload the file. It asks for nothing: its Prometheus is a variable that defaults to the datasource whose uid is `prometheus`, as Peal provisions it.
- **One flow, every trace.** A flow's spans share `domain.correlation_id`, the id of its first command. A projection batch lists the flows it served in `domain.correlation_ids`, and links to each event's span. In Grafana's Explore, on Tempo:

```
{ span.domain.correlation_id = "<id>" || span.domain.correlation_ids = "<id>" || link.domain.correlation_id = "<id>" }
```

## Left out on purpose

- The API rate limit: a workspace's own limit, the counters and the policies. They belong to a context of their own, and a count per request is not something to event-source.
- Erasing and exporting a workspace's data, in every model.
- Hosting the nine models not hosted yet: each needs the server's adapters for its ports (the platforms' comment, metric, ad and site APIs, the outbound HTTP client and its guard, the mailer's notices, the language models) and the cross-model policies its report lists.
- The real platforms: publishing, social accounts and the gate reach only the fake platform (`PEAL_FAKE_PLATFORM=on`), in process; the `SocialAccountGate` cluster entity is not built.
- The payment provider: billing's `Payments` is in memory, and the provider's webhooks are not mapped to commands.
- Feed reading: the guarded public reader is not ported, so every feed read is refused.
- Partner keys: a request carrying one is refused with 401 until the session knows them.
- The web app's pages that sign-in sends people to (`/confirm-email`, `/reset-password`, `/invitations/<id>`, `/device`, `/oauth/consent`, `/oauth/workspace`, `/login`).
