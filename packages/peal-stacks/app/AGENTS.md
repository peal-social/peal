# The App stack

`peal-stacks-app`: Peal's server on a one-node Docker swarm, as one Alchemy
stack (`alchemy.run.ts`, its program in `src/App.ts`, its typed handle in
`src/Stack.ts`). One code path runs three kinds of stage; what differs is
the stage's settings, one typed record per kind
(`peal-server/src/Docker/Settings.ts`):

| Kind | Stage | Engine | State |
| --- | --- | --- | --- |
| local | one per checkout (`live_<user>_<folder>`, `scripts/stage.sh`) | the Docker CLI's current context | `.alchemy/` here |
| sandbox | `sandbox` | the server's, over SSH (`PEAL_DOCKER_HOST`) | Cloudflare's state store |
| production | `production` | the server's, over SSH (`PEAL_DOCKER_HOST`) | Cloudflare's state store |

## What it declares

Every stage: the swarm (`peal-server/Docker/Engine`), Postgres with
production's image and pgBackRest (`peal-server/Docker/Postgres`), the
server's base image (Node, sharp's C++ runtime, a static ffprobe:
`peal-server/Docker/Runtime`), the cluster's two runners and the Api
service on it (`Peal`, `PealApi`): every model the server hosts, with
sign-in's mail through the mailer the settings name and product analytics
(off without `PEAL_POSTHOG_KEY`). Then the telemetry stack (`src/`: the
collector, Tempo, Loki, Prometheus, Grafana) on an internal network.
Development's configuration files on a local stage; production's
(retention, the host's metrics with `/` mounted at `/hostfs`) on a server.
Grafana's dashboards are provisioning files in its image; its data
sources are `Grafana.DataSource` resources (`peal-stacks-providers`) on a
stage whose Grafana the deploying machine reaches (a developer's), and a
provisioning file in the image on a server's stage, until the deploy
reaches that Grafana through the tunnel (`src/Grafana.ts`).

A local stage adds the development services (`src/DevServices.ts`): Mailpit,
the S3 store (SeaweedFS) with its bucket and the payment provider's mock,
plain containers on the loopback address, which the server reaches on its
network. `alchemy deploy` replaces `nx run peal-docker:up`. The stage
publishes the Api on a port of its own (20000 to 29999, from the stage's
name), and Grafana and the development services on ports Docker picks;
the deploy prints them.

A server's stage adds, each where its settings want it: the tunnel's
connector (`src/Tunnel.ts`), the site and the docs as static files
(`Site.ts`), the docs server (`DocsServer.ts`), the blog with its database
and role on the stack's Postgres (`Blog.ts`), and the web app (`Web.ts`),
skipped with a warning while `packages/peal-web` is parked. Nothing is
published on a server: the connector reaches each origin by its alias on a
network of their own (`peal-server/Docker/Edge`), and the tunnel's routes
name those addresses (`originUrl`). The stage reads the Environment
stack's outputs (the tunnel's token, the blog's bucket, the docs'
Turnstile keys) and the Servers stack's (the architecture, which must be
amd64).

## Settings

The plain settings are in the typed record; the stack gives the server's
to Alchemy as the first source of `Config` (`src/Secrets.ts`), then `.env`,
then the process environment, which override it. The Api gets each one it
reads while it is constructed; the runners get them all from
`peal-server/Docker/RunnerSettings`, provided to their pool, since a
runner builds the models' settings only once it runs. On a developer's
stage the S3 store listens on the Api's port minus 10000, the address the
URLs the server signs name (`PEAL_S3_PUBLIC_ENDPOINT`). Secret settings
come from the operator's environment only:

- `PEAL_DOCKER_HOST` (a server's stage, optional): `ssh://ops@<host>`, the
  server's SSH address through the tunnel; without it, the Servers stack's
  address. Never in Git;
- `PEAL_TOKEN_KEYS` (a server's stage, required): the key the connected
  social accounts' tokens are sealed with, the same for the Api and every runner.
  A developer's stage derives a synthetic one from its name
  (`localSecrets`);
- `PEAL_VISITOR_SALT` (a server's stage, required): the key a visitor's
  address is hashed with, one for every process; synthetic on a
  developer's stage;
- `BETTER_AUTH_SECRET` (optional): without it, Better Auth's own generated
  secret, kept in the stack's state;
- `DOCS_ASSISTANT_MODEL`, `DOCS_ANTHROPIC_API_KEY` (production, the docs
  server);
- `PEAL_BLOG_RESEND_API_KEY` (optional: the blog mails with it).

## Stages

Several checkouts run this stack on one machine. Never run `alchemy`
directly for a local stage: use the Nx targets, which name the stage after
the checkout:

```sh
bun nx run peal-stacks-app:plan
bun nx run peal-stacks-app:deploy
bun nx run peal-stacks-app:destroy
```

The swarm is the engine's, shared by every local stage: a stage adopts it
and leaves it on destroy. Destroy your stage before deleting a worktree:
its state is in `.alchemy/` here. A server's stage is deployed with
`alchemy deploy --stage sandbox` (then `production`) from the operator's
machine, after the Environment and Servers stacks.

Grafana's `admin` password is in the stack's state and in the service's
environment; read it into a variable, never print it.

## What Alchemy's Docker resources cannot keep yet

- A swarm service takes no tmpfs, no `no-new-privileges`, no dropped
  capabilities and no memory limit: read-only services get a volume for
  their scratch space, and the rest waits for `Docker.Service`.
- A swarm service publishes on every address, never the loopback alone, so
  on a server nothing is published. The host's gauges (backups, disks)
  posted to the collector's loopback port have no way in yet.
- The pool's runners join one network, so the collector shares
  Postgres's; and the pool takes no read-only root.
- There is no resource for Swarm secrets: passwords travel in service
  environments, readable with `docker service inspect`.
