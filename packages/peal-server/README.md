# peal-server

The server that hosts every domain model: the Drizzle stores and their migrations, the public API's handlers, the redirect, the staff routes, MCP, a local entry, and the runtime classes the App stack deploys (`src/Docker/`). It exports its telemetry over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and `grafana/domain-models.json` is the models' dashboard.

The layout, the dependency rule and how to run and test it are in [`packages/peal-domain/README.md`](../peal-domain/README.md).

## Deploy

The server runs on Docker swarm through the App stack, `packages/peal-stacks/app` ([its guide](../peal-stacks/app/AGENTS.md)): `bun nx run peal-stacks-app:deploy` deploys this checkout's own stage, and prints the Api's address as `url`. What the stack runs lives here, in `src/Docker/`:

- `Engine.ts`: the swarm every resource lands on, and where a server's stage names its engine.
- `Postgres.ts`: Postgres (production's image, with pgBackRest), its volume, network and password, given to the cluster as its database.
- `Peal.ts`: the cluster's pool of runners, and the models as the runners and the Api host them.
- `PealApi.ts`: every route, as a swarm service in front of the pool.

`bun scripts/drive.ts <url>` checks a deployed stack end to end, and `bun scripts/key.ts <url> <file>` makes a synthetic owner and an API key for trying `peal` or `/mcp` against it.
