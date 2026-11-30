# The App stack

`peal-stacks-app`: Peal's server on a one-node Docker swarm, as one Alchemy
stack (`alchemy.run.ts`, its typed handle in `src/Stack.ts`). It declares:

- the swarm (`peal-server/Docker/Engine`), on the Docker CLI's current
  context today; a server's stage changes `contextName` there to a
  `Docker.Context` over SSH, and nothing else;
- Postgres (`peal-server/Docker/Postgres`): production's image
  (`packages/peal-docker/postgres.Dockerfile`, with pgBackRest), a volume a
  server's stage keeps on destroy, an overlay network, a generated password,
  given to the cluster with `Cluster.Database.fromUrl`;
- the cluster's pool of two runners and the Api service
  (`peal-server/Docker/Peal`, `PealApi`), both models hosted;
- the telemetry stack (`src/`): the collector, Tempo, Loki, Prometheus and
  Grafana, each from a pinned image with its configuration copied in
  (`images/*.Dockerfile`, built from `packages/peal-docker/config/`), on an
  internal network, with volumes. Grafana provisions
  `packages/peal-server/grafana/*.json`.

The server's processes export over OTLP to the collector
(`peal-server/Telemetry`): the Api through its bootstrap, the runners
through `RunnerTelemetry`, provided to their pool.

## Stages

Several checkouts run this stack on one machine. Never run `alchemy`
directly: use the Nx targets, which name the stage after the checkout
(`live_<user>_<folder>`, `dev_<user>_<folder>` for `dev`,
`scripts/stage.sh`):

```sh
bun nx run peal-stacks-app:plan
bun nx run peal-stacks-app:deploy
bun nx run peal-stacks-app:destroy
```

No resource has a fixed name or host port: the swarm picks the Api's and
Grafana's ports, and the deploy prints them as the `url` and `grafana`
outputs. The swarm is the engine's, shared by every local stage: a stage
adopts it and leaves it on destroy. Destroy your stage before deleting a
worktree: its state is in `.alchemy/` here.

Grafana's `admin` password is in the stack's state and in the service's
environment; read it into a variable, never print it.
