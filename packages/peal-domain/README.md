# The domain models

Two of Peal's contexts, short links and audit logs, remodelled with [`@alchemy.run/domain`](https://alchemy.run/domain), and the packages Peal builds on them: the public API's contract, a server, an MCP server and a command line. They replace Peal's former server, contract and command line, which `main` still holds until the migration is done.

They follow Alchemy's and Effect's conventions, not Peal's: one `<Noun>.<kind>.ts` file per building block, one id per `<Noun>.id.ts` file, a command file holding its events and rejections, schemas named like their types. The root lint and format checks skip their folders (`alchemyPackages` in the root `oxfmt.config.ts`). Typecheck uses the repository's `tsconfig.base.json`, with Effect's language service.

## Packages

Each is an Nx project and a member of the root workspace.

| Folder | Package | What it is |
| --- | --- | --- |
| `packages/peal-domain/shared/` | `peal-domain-shared` | What more than one model names: the ids (`Workspace.id.ts`, `Channel.id.ts`, `Post.id.ts`, `PostTarget.id.ts`, `User.id.ts`), the calendar day, who is asking (`Actor.ts`, `CurrentActor.context.ts`), the session and audit middlewares, the shared rejections and the permission guards. |
| `packages/peal-domain/short-links/` | `peal-domain-short-links` | The short links model and its stories. |
| `packages/peal-domain/audit-logs/` | `peal-domain-audit-logs` | The audit logs model and its stories: each workspace's record of the commands its members sent, kept 90 days. |
| `packages/peal-contract/` | `peal-contract` | The public HTTP API: its groups, their request, response and error schemas, and its OpenAPI document (`out/openapi.json`). Apache-2.0, as the SDKs will be generated from it. It also carries, unchanged, the former contract's plain value modules that the site, the docs and peal-ui read (`peal-contract/rate-card`, `billing-plans`, `data-processing`, `docs-link`, `platform`, `post-text`, `media-content-type`, `ad-network`), imported by path. |
| `packages/peal-server/` | `peal-server` | Hosts every model: the platform, the Drizzle stores and their migrations, the session and audit implementations, the public API's handlers, the redirect, the staff routes, the Domain protocol the CLI speaks, `/mcp`, a local entry and the Docker swarm target on Effect Cluster (`alchemy.run.ts`). |
| `packages/peal-mcp/` | `peal-mcp` | The MCP tools of the models' Apis, with its own lists of what an agent gets (`out/tools.json`). |
| `packages/peal-cli/` | `peal-cli` | The `peal` command, one subcommand per domain, with its own lists of what a person gets (`out/help.txt`). Its bin is `peal`. |

Each package exports its sources by path (`peal-domain-shared/Workspace.id`), and depends on the others with `workspace:*`.

## The dependency rule

- A model depends on `peal-domain-shared`, `@alchemy.run/domain` and `effect`, and never on another model.
- What one model would need of another is a port declared in the model that needs it, and implemented in `peal-server` with the other model's Api. The short links model's `LinkStanding` is such a port.
- `peal-contract` depends on `peal-domain-shared` and `effect` only. Where the public API promises what a model also says (a page size, a range of days, the surfaces of an audit log), the contract declares its own value, and `peal-server`'s `test/Contract.test.ts` fails when the two part.
- `peal-mcp` and `peal-cli` depend on the models and shared.
- `peal-server` depends on everything. The tests that run the CLI against the whole server are its own (`test/Cli.test.ts`).

## Names

A name means one thing inside its model, and never repeats the model's own name: the context already says it. Inside the short links model the word is "link" (`Link`, `CreateLink`, `DisableLink`, `LinkNotFound`), a counted follow of one is a click (`RecordClick`, `LinkClicked`, kept on a `ClickDay`), the workspace's choice is its `Settings` (`ChooseDefault`, the `Default` view), and a link's clicks are read with the `Clicks` view and the `List` query. "Visit" is left for the raw request the redirect answers, before it is known to count as a click (`CountedVisit.ts`). Inside the audit logs model one line of the log is an entry (`RecordEntry`, `EntryIndex`, `EntryLedger`, the `List` query), kept in a day's book, the `LogDay`. Commands are `<Verb><Noun>`. The Apis are named by who they serve: `MemberApi`, `StaffApi`, `InternalApi`. Where two models' names meet in one file of the server, the import says which (`MemberApi as ShortLinksApi`).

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
bun nx run-many -t typecheck,test -p peal-domain-shared,peal-domain-short-links,peal-domain-audit-logs,peal-contract,peal-mcp,peal-cli,peal-server
```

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

This serves everything on http://localhost:8787, with both models in memory in one Bun process. Docker is not used, and nothing is kept when it stops. A request says who it acts for in its `x-peal-actor` header, as JSON. This stand-in takes the place of a sign-in:

```sh
curl localhost:8787/api/v1/links/status \
  -H 'x-peal-actor: {"_tag":"Member","userId":"user-1","workspaceId":"ws-1","permissions":["post:read"]}'
```

Set `SHORT_LINKS_TEST_ROUTES=on` to have `POST /test/create` create links as publishing would.

## The command line

```sh
export PEAL_URL=http://localhost:8787
export PEAL_ACTOR='{"_tag":"Member","userId":"user-1","workspaceId":"ws-1","permissions":["post:read","organization:update","audit-logs:read"]}'
bun packages/peal-cli/src/bin.ts --help
bun packages/peal-cli/src/bin.ts short-links choose-default --workspace-id ws-1 --by-default true
bun packages/peal-cli/src/bin.ts audit-logs list
```

A command prints its receipt as JSON, with the reply in `reply`. A rejection is written to stderr as JSON, and the command exits with code 1.

## MCP

The server answers MCP at `/mcp` (Streamable HTTP). An MCP client opens a session with `initialize`, and signs in with the same header as any other client. A command's tool answers its receipt, with the reply in `reply`. `peal-mcp/out/tools.json` lists the tools.

## Regenerate the generated files

```sh
bun nx run-many -t generate -p peal-contract,peal-mcp,peal-cli
```

This writes `peal-contract/out/openapi.json`, `peal-mcp/out/tools.json` and `peal-cli/out/help.txt`. Each package's tests fail while its file is stale.

## Deploy on a local Docker swarm

Docker must be in swarm mode. Turn it on once:

```sh
docker swarm init
```

Deploy Postgres, two runners hosting both models, and the server's container:

```sh
bun nx run peal-server:deploy -- --yes
```

The server listens on http://localhost:8080. Check it end to end:

```sh
bun nx run peal-server:drive -- http://localhost:8080
```

Tear it down:

```sh
bun nx run peal-server:destroy -- --yes
docker swarm leave --force
```

`destroy` removes the services, the network, the volume and the current images. Runner images from earlier deploys keep their tags: list them with `docker images | grep pealdomain` and remove them with `docker rmi`. It also leaves the `postgres:17-alpine` image it pulled.

## Observability

The server exports traces, metrics and logs over OTLP to the collector `OTEL_EXPORTER_OTLP_ENDPOINT` names, as `peal-server` (`OTEL_SERVICE_NAME` overrides it), and nothing when it is unset (`peal-server/src/Telemetry.ts`). Peal's development stack runs that collector, with Tempo, Loki, Prometheus and Grafana behind it.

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
- Erasing and exporting a workspace's links and audit logs.
