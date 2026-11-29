# peal-domain

An experiment. Two of Peal's contexts, short links and audit logs, remodelled with [`@alchemy.run/domain`](https://alchemy.run/domain), and the three surfaces Peal would build on them: a server, an MCP server and a command line. It is not wired into the real `peal-server`, and nothing in Peal depends on it.

It follows Alchemy's and Effect's conventions, not Peal's: one `<Noun>.<kind>.ts` file per building block, one id per `<Noun>.id.ts` file, a command file holding its events and rejections, schemas named like their types. The root lint and format checks skip this folder.

It is a workspace of its own, with its own `bun.lock`. The repository's root workspace leaves it out (`"!packages/peal-domain"`), so installing here touches nothing outside this folder.

## Packages

| Folder | Package | What it is |
| --- | --- | --- |
| `kernel/` | `peal-kernel` | What more than one model names: the ids (`Workspace.id.ts`, `Channel.id.ts`, `Post.id.ts`, `PostTarget.id.ts`, `User.id.ts`), the calendar day, who is asking (`Actor.ts`, `CurrentActor.context.ts`), the session and audit middlewares, the shared rejections and the permission guards. |
| `shortlinks/` | `peal-shortlinks` | The short links model and its stories. |
| `audit-logs/` | `peal-audit-logs` | The audit logs model and its stories: each workspace's record of the commands its members sent, kept 90 days. |
| `server/` | `peal-server` | Hosts both models on a platform. It serves the public HTTP API, the redirect, the staff routes, the Domain protocol the CLI speaks, and `/mcp`. It has a local entry and a Docker swarm target on Effect Cluster. |
| `mcp/` | `peal-mcp` | The MCP tools of both models' Apis, with its own lists of what an agent gets. |
| `cli/` | `peal-cli` | The `peal` command, one subcommand per domain, with its own lists of what a person gets. |

Each package exports its sources by path (`peal-kernel/Workspace.id`), and depends on the others with `workspace:*`.

## The audit logs

Today's `activity` context holds two things: the audit log and the API rate limit. Only the first is modelled here. The second belongs to a context of its own.

Every command a member sends is recorded at the domain boundary, by the `Audited` middleware (`kernel/src/Audit.middleware.ts`, implemented in `server/src/AuditLogs/AuditedLive.ts`). A member-facing command lists it after `Session`. Because every surface reaches a model through its Api, this one point covers the public API, the Domain protocol the CLI speaks, and MCP tool calls.

- **What an audit log holds.** The operation (`<api>.<Command>`, such as `shortlinks.ChooseShortLinkDefault`), how it ended (`succeeded`, or the rejection that refused it), who did it, the ids it named, the request's id, the time, and the surface it came through (`api`, `rpc` or `mcp`).
- **How the surface is set.** Each entry route of the server sets it in a header it controls, and replaces any value a client sent, so a caller cannot choose what the log says.
- **Reads** are not recorded, and neither is recording itself.
- **Refused before the domain.** A public request refused before it reaches the domain, such as a body that does not decode, is not recorded.
- **Staff commands** (turning a short link off and on) are not recorded here. They name a code, not a workspace, and today they go to the staff's own audit log.

## The dependency rule

- A model depends on `peal-kernel`, `@alchemy.run/domain` and `effect`, and never on another model.
- What one model would need of another is a port declared in the model that needs it, and implemented in `peal-server` with the other model's Api. The shortlinks model's `LinkStanding` is such a port, kept in the server.
- `peal-mcp` and `peal-cli` depend on the models' Apis and the kernel.
- `peal-server` depends on everything.

## Each surface owns what it exposes

- **Public HTTP API.** Hand-shaped in the contract's style. It has a group per domain: `/api/v1/links` and `/api/v1/audit-logs`. Each group answers in its own response schemas, never the models' replies as they are, and its handlers call the models' Apis in process. Its OpenAPI document, `server/out/public-openapi.json`, is what an SDK would be generated from.
- **MCP and CLI.** Built on the models' Apis with `toMcp` and `toCli`. Each keeps its own `expose` lists, in `mcp/src/PealMcp.ts` and `cli/src/Peal.ts`. Neither exposes the staff or internal Apis.
- **Staff routes.** The staff Api is served as `toHttpApi` publishes it, under `/staff/shortlinks`. It is an internal tool.

## Install and test

```sh
bun install
bun run typecheck   # tsc -b over every package
bun run test        # each package's tests; the server's store suites also on Postgres
```

## The Postgres stores

Each model reads its query from a port it owns, `LinkIndex` in `shortlinks` and `AuditLogIndex` in `audit-logs`, which its projection writes. Each has two implementations: one in memory beside the port, for the stories and `bun run dev`, and one on Postgres with Drizzle in `server`, for the cluster.

- **Schema.** `server/src/ShortLinks/schema.ts` and `server/src/AuditLogs/schema.ts` declare the tables with Drizzle, each model in a Postgres schema of its own (`shortlinks`, `audit_logs`), beside the store that queries them (`DrizzleLinkIndex.ts`, `DrizzleAuditLogIndex.ts`).
- **Queries.** The stores open their database with `Drizzle.Postgres` from `@alchemy.run/drizzle`, given an Effect of the redacted URL (`INDEX_DATABASE_URL`, else `CLUSTER_DATABASE_URL`). Each query is an Effect. The pool opens on the first query and closes with the store's Layer, so a process keeps one pool per store. A failed query is a defect, as the ports have no error.
- **Migrations.** After changing a schema, run `bun run db:generate` in `server`: drizzle-kit writes a folder in `server/drizzle/` with its SQL and snapshot, and `scripts/embed-migrations.ts` copies the SQL into `src/Migrations.generated.ts`, since the program on the cluster runs from a bundle without that folder. Review and commit all three. Every process applies the pending migrations before its stores start, with Drizzle's migrator, in one transaction holding an advisory lock: the two runners and the server's container start together, and each migration runs once. No table is created any other way.
- **Tests.** `server/test/stores/` runs one suite per port against both implementations, so they cannot drift apart. The Postgres half uses `DATABASE_URL` when set. Otherwise it starts one `postgres:17-alpine` container on a free local port and removes it, with its volume, when the run ends. Without Docker it is skipped, and the skipped suites say why. The same folder checks that three migrations started at once apply each file once, and that `Migrations.generated.ts` matches `drizzle/`.

## Run it locally

```sh
bun run dev
```

This serves everything on http://localhost:8787, with both models in memory in one Bun process. Docker is not used, and nothing is kept when it stops. A request says who it acts for in its `x-peal-actor` header, as JSON. This stand-in takes the place of a sign-in:

```sh
curl localhost:8787/api/v1/links/status \
  -H 'x-peal-actor: {"_tag":"Member","userId":"user-1","workspaceId":"ws-1","permissions":["post:read"]}'
```

Set `SHORTLINKS_TEST_ROUTES=on` to have `POST /test/issue` issue links as publishing would.

## The command line

```sh
export PEAL_URL=http://localhost:8787
export PEAL_ACTOR='{"_tag":"Member","userId":"user-1","workspaceId":"ws-1","permissions":["post:read","organization:update","audit-logs:read"]}'
bun cli/src/bin.ts --help
bun cli/src/bin.ts shortlinks choose-short-link-default --workspace-id ws-1 --by-default true
bun cli/src/bin.ts audit-logs audit-log-list
```

A rejection is written to stderr as JSON, and the command exits with code 1.

## MCP

The server answers MCP at `/mcp` (Streamable HTTP). An MCP client signs in with the same header as any other client. `mcp/out/tools.json` lists the tools.

## Regenerate the generated files

```sh
bun run generate
```

This writes `server/out/public-openapi.json`, `mcp/out/tools.json` and `cli/out/help.txt`.

## Deploy on a local Docker swarm

Docker must be in swarm mode. Turn it on once:

```sh
docker swarm init
```

Deploy Postgres, two runners hosting both models, and the server's container:

```sh
bun run deploy --yes
```

The server listens on http://localhost:8080. Check it end to end:

```sh
bun server/scripts/drive.ts http://localhost:8080
```

Tear it down:

```sh
bun run destroy --yes
docker swarm leave --force
```

`destroy` removes the services, the network, the volume and the current images. Runner images from earlier deploys keep their tags: list them with `docker images | grep pealdomain` and remove them with `docker rmi`. It also leaves the `postgres:17-alpine` image it pulled.

## Left out on purpose

- The API rate limit: a workspace's own limit, the counters and the policies. They belong to a context of their own, and a count per request is not something to event-source.
- Erasing and exporting a workspace's links and audit logs.
