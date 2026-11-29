# peal-domain

An experiment. Two of Peal's contexts, short links and activity, remodelled with [`@alchemy.run/domain`](https://alchemy.run/domain), and the three surfaces Peal would build on them: a server, an MCP server and a command line. It is not wired into the real `peal-server`, and nothing in Peal depends on it.

It follows Alchemy's and Effect's conventions, not Peal's: one `<Noun>.<kind>.ts` file per building block, one id per `<Noun>.id.ts` file, a command file holding its events and rejections, schemas named like their types. The root lint and format checks skip this folder.

It is a workspace of its own, with its own `bun.lock`. The repository's root workspace leaves it out (`"!packages/peal-domain"`), so installing here touches nothing outside this folder.

## Packages

| Folder | Package | What it is |
| --- | --- | --- |
| `kernel/` | `peal-kernel` | What more than one model names: the ids (`Workspace.id.ts`, `Channel.id.ts`, `Post.id.ts`, `PostTarget.id.ts`, `User.id.ts`), the calendar day, who is asking (`Actor.ts`, `CurrentActor.context.ts`), the session middleware, the shared rejections and the permission guards. |
| `shortlinks/` | `peal-shortlinks` | The short links model and its stories. |
| `activity/` | `peal-activity` | The activity model and its stories: each workspace's log of the requests that changed something, kept 90 days, and the request limit staff give a workspace. |
| `server/` | `peal-server` | Hosts both models on a platform. It serves the public HTTP API, the redirect, the staff routes, the Domain protocol the CLI speaks, and `/mcp`. It has a local entry and a Docker swarm target on Effect Cluster. |
| `mcp/` | `peal-mcp` | The MCP tools of both models' Apis, with its own lists of what an agent gets. |
| `cli/` | `peal-cli` | The `peal` command, one subcommand per domain, with its own lists of what a person gets. |

Each package exports its sources by path (`peal-kernel/Workspace.id`), and depends on the others with `workspace:*`.

## The dependency rule

- A model depends on `peal-kernel`, `@alchemy.run/domain` and `effect`, and never on another model.
- What one model would need of another is a port declared in the model that needs it, and implemented in `peal-server` with the other model's Api. The shortlinks model's `LinkStanding` is such a port, kept in the server.
- `peal-mcp` and `peal-cli` depend on the models' Apis and the kernel.
- `peal-server` depends on everything.

## Each surface owns what it exposes

- **Public HTTP API.** Hand-shaped in the contract's style. It has a group per domain: `/api/v1/links` and `/api/v1/workspace/activity`. Each group answers in its own response schemas, never the models' replies as they are, and its handlers call the models' Apis in process. Its OpenAPI document, `server/out/public-openapi.json`, is what an SDK would be generated from.
- **Activity recording.** A middleware on the whole public API keeps every changing request in the activity log, as `<group>.<endpoint>`.
- **MCP and CLI.** Built on the models' Apis with `toMcp` and `toCli`. Each keeps its own `expose` lists, in `mcp/src/PealMcp.ts` and `cli/src/Peal.ts`. Neither exposes the staff or internal Apis.
- **Staff routes.** The staff Apis are served as `toHttpApi` publishes them, under `/staff/shortlinks` and `/staff/activity`. They are internal tools.

## Install and test

```sh
bun install
bun run typecheck   # tsc -b over every package
bun run test        # each package's tests, all in memory
```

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
export PEAL_ACTOR='{"_tag":"Member","userId":"user-1","workspaceId":"ws-1","permissions":["post:read","organization:update","activity:read"]}'
bun cli/src/bin.ts --help
bun cli/src/bin.ts shortlinks short-link-default get --key ws-1
bun cli/src/bin.ts activity activity-list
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

- The rate limiter's counters and policies (`request-limiter.ts`, `rate-limit.ts`). A count per request is not something to event-source. It stays a plain store behind a port, and only the limit staff set is modelled here.
- Erasing and exporting a workspace's links and activity.
- Billing's part in the request limit: whether the server bills, and the free tier.
