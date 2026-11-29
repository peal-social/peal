# peal-domain-shortlinks

An experiment. Peal's `shortlinks` context, remodelled with [`@alchemy.run/domain`](https://alchemy.run/domain): event-sourced aggregates, a decision, views, a projection and a query on Effect. It is not wired into `peal-server`, and nothing in Peal depends on it.

It follows Alchemy's own conventions, not Peal's: one `<Noun>.<kind>.ts` file per building block, a command file holding its events and rejections, schemas named like their types. The root lint and format checks skip this folder.

It is a standalone package with its own `bun.lock`. It is not a member of the root workspace.

## Layout

```text
src/                     the model: imports @alchemy.run/domain and effect only
  ShortLink/             ShortLink and PartLinks aggregates, the Issuance decision, the Redirect view
  Clicks/                LinkDay (a book per link and UTC day), ShortLinkClicks, LinkLedger, ShortLinkReport
  Workspace/             each workspace's default and its view
  ShortLinks.model.ts    the model and its handlers
  *.api.ts               WorkspaceApi, StaffApi, InternalApi
server/
  ShortLinksLive.ts      hostShortLinks(platform, index): the model on any platform
  follow.ts, issue.ts    the redirect and publishing's use cases, over InternalApi
  PublicApi.ts           a contract-style HTTP API (/api/v1/links) that calls WorkspaceApi in process
  Http.ts                every route the Api's container serves
  PgLinkIndex.ts         the link index on Postgres
  Docker/                Postgres, two runners and the Api's container on a local Docker swarm
  generate.ts            writes out/
alchemy.run.ts           the stack
scripts/drive.ts         drives a deployed stack over HTTP and checks every answer
scripts/redirect.k6.js   measures the redirect
test/                    stories, Api tests and the public API's tests, all in memory
out/                     what the Api's generated surfaces look like
```

## Install and test

```sh
bun install
bun run typecheck
bun run test
```

The tests run the whole model in memory. They need no Docker and no database.

## Regenerate out/

```sh
bun run generate
```

It writes the OpenAPI document `toHttpApi` makes of WorkspaceApi (`out/openapi.json`), the CLI's help (`out/cli-help.txt`), the MCP tools (`out/mcp-tools.json`) and the public API's OpenAPI document (`out/public-openapi.json`).

## Deploy on a local Docker swarm

Docker must be in swarm mode. Turn it on once:

```sh
docker swarm init
```

Deploy Postgres, two runners and the Api's container:

```sh
bun run deploy --yes
```

The first deploy builds two images and takes about a minute. The Api listens on http://localhost:8080. A request says who it acts for in its `x-peal-actor` header, as JSON, because this is an experiment and has no sign-in:

```sh
curl localhost:8080/api/v1/links/status \
  -H 'x-peal-actor: {"_tag":"Member","workspaceId":"ws-1","permissions":["post:read"]}'
```

`POST /test/issue` issues links as publishing would, `GET /l/{code}` is the redirect, `/api/v1/links` is the public API, and `POST /staff/DisableShortLink` and `/staff/EnableShortLink` are the staff's commands.

Check it end to end, and measure the redirect:

```sh
bun run drive
k6 run -e RUN=first -e RATE=100 -e DURATION=60s scripts/redirect.k6.js
```

## Tear it down

```sh
bun run destroy --yes
docker swarm leave --force
```

Destroy removes the services, the network, the volume and the current images. Runner images from earlier deploys keep their tags: list them with `docker images | grep pealshortlinks` and remove them with `docker rmi`. It also leaves the `postgres:17-alpine` image it pulled.
