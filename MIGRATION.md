# Migration to Alchemy

This branch moves Peal onto [Alchemy](https://alchemy.run): its infrastructure
as code (`alchemy`, `@alchemy.run/docker`, `@alchemy.run/cloudflare`,
`@alchemy.run/effect-cluster` and the others) and its domain framework
(`@alchemy.run/domain`). This file is the map: what exists today, what
replaces it, what is deleted, what is still to decide, and where the work
stands.

It was written on 2026-11-30 from two readings:

- Alchemy's documentation and source at commit `449ba5c`
  (`website/src/content/docs/` and `packages/`), section by section. A page
  is cited as `alchemy.run/<path>`.
- An inventory of Peal at commit `e255d139a`: every server context, the
  shared kernel, the composition root, the images, the Pulumi and Ansible
  projects, CI and the clients. The old code is gone from this branch, so
  read it on `main`, or with `git show e255d139a:<path>`.

Where a line says "to check", the capability was seen in Alchemy's list of
resources but its options were not read against Peal's need.

## Decisions taken

| Date       | Decision                                                                                                                                                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-29 | The server moves to `@alchemy.run/domain` on Effect Cluster. Alchemy being in beta is not an objection: general availability is planned for early January 2027 and the API may break until then.                                                                                                                          |
| 2026-11-29 | The public HTTP API stays a hand-shaped `HttpApi` whose handlers call the domain in process. Only the TypeScript SDK (maybe Python later) is generated, from its OpenAPI document. The other SDKs go.                                                                                                                     |
| 2026-11-29 | The command line and the MCP server are built on the Domain Apis with `toCli` and `toMcp`, each with its own `expose` lists. Their calls are recorded in the audit log.                                                                                                                                                   |
| 2026-11-29 | Projection stores are Drizzle on Effect Postgres (`@alchemy.run/drizzle/Postgres`), with committed drizzle-kit migrations.                                                                                                                                                                                                |
| 2026-11-30 | A declaration never repeats its model's name. Names follow what established APIs in the field use. The public path of short links is `/api/v1/links`.                                                                                                                                                                     |
| 2026-11-30 | The web app calls the Domain Apis directly. The public contract shrinks to what outside developers use.                                                                                                                                                                                                                   |
| 2026-11-30 | No parallel `-next` packages: the new packages take the old names on this branch, and the old code is deleted now. `main` is the reference to port from.                                                                                                                                                                  |
| 2026-11-30 | Everything Alchemy core offers is used: Postgres, networks, volumes, the telemetry containers, Cloudflare, secrets and CI settings become resources of Alchemy stacks.                                                                                                                                                    |
| 2026-11-30 | Apache-2.0 everywhere. The Functional Source License is dropped, for every package.                                                                                                                                                                                                                                       |
| 2026-11-30 | `packages/peal-infra` is `packages/peal-stacks`: one package per Alchemy stack, beside the Pulumi and Ansible projects until they are replaced.                                                                                                                                                                           |
| 2026-11-30 | Outside services are reached through the `@distilled.cloud` SDKs where one exists (the hosting company, Grafana, PostHog, Stripe, Resend, Cloudflare), at deploy time as resources and at run time as clients. They install from `https://pkg.distilled.cloud/@distilled.cloud/<name>/branch:main` until they are on npm. |
| 2026-11-30 | The proposals of this map are accepted as the starting point, to refine as the work shows: the models of the table below, and the proposals marked in "Starting points".                                                                                                                                                  |
| 2026-11-30 | Names come from the field: before a model's concepts are named, the public APIs of the established products are compared and the most common word is taken. No product's name is written in the repository.                                                                                                               |
| 2026-11-30 | Later: SDKs of Peal's own for the social platforms, generated from each platform's API description the way the `@distilled.cloud` SDKs are, to replace the hand-written platform clients.                                                                                                                                 |
| 2026-12-01 | Alchemy and distilled follow the newest build of their `main`, pinned by commit and moved by a daily workflow (`scripts/upstream-builds.ts`). `@alchemy.run/ai` and `@alchemy.run/pi` are built from Alchemy's sources at that commit (`vendor/alchemy-ai/`) until its registry serves them.                              |

## The target

```text
packages/
  peal-domain/
    shared/                what several models name: ids, the actor, Session
    short-links/           one package per Domain.Model
    audit-logs/
    <model>/               one per bounded context, as each is ported
  peal-contract/           the public HttpApi, its schemas, openapi.json
  peal-server/             hosts every model: platform, stores, adapters,
                           public handlers, the services the stacks deploy
  peal-mcp/                the MCP server, toMcp over the models' Apis
  peal-cli/                `peal`, toCli over the models' Apis
  peal-web/                the Next.js app, a client of the Domain Apis
  peal-stacks/             one package per stack: account, environment,
                           app, uptime, each with its alchemy.run.ts
```

A model package imports `@alchemy.run/domain`, `effect` and `shared` only.
The server implements what a model declares: middleware, outside systems,
stores, telemetry. What one model needs from another is a port, implemented
in the server with the other model's Api (`alchemy.run/domain/project-layout`,
`alchemy.run/domain/model`).

## Alchemy core: the infrastructure

### Stacks

Pulumi already has the shape Alchemy recommends when lifecycles differ
(`alchemy.run/project-structure/monorepo`): one project for the account and
one for each environment. The server's deployment becomes a third.

| Stack         | Stages                                                      | Holds                                                                                                                                                                            | Replaces                                                                              |
| ------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `Account`     | one                                                         | Both zones and their settings, rulesets, DNSSEC, Email Routing, the Access identity providers, the repository's settings                                                         | Pulumi's `account` project (34 resources)                                             |
| `Environment` | `sandbox`, `production`                                     | The tunnel and its ingress, DNS records, Access applications, the buckets, Stripe's catalogue and webhook endpoint, Turnstile                                                    | Pulumi's `environment` project (26 and 23 resources), dashboard work                  |
| `Servers`     | `sandbox`, `production`, `uptime`                           | The server itself at the hosting company: the instance, its address, its security group, its volumes, and the first-boot script that sets up accounts, sshd, upgrades and Docker | Servers made by hand; the roles `system`, `ssh`, `docker`, `firewall`                 |
| `App`         | `sandbox`, `production`, one per developer and per worktree | The Docker context, the swarm, Postgres, the cluster's pool, the Api service, the web app, the site, the docs, the blog, the telemetry containers                                | `compose.production.yaml`, the `peal_release`, `peal_runtime` and `cloudflared` roles |
| `Uptime`      | one                                                         | Gatus, the status page and Caddy on the uptime server                                                                                                                            | The `uptime` role                                                                     |

Each later stack reads the earlier one through a typed handle
(`class Environment extends Alchemy.Stack<Environment, {...}>()("Environment")`,
`alchemy.run/project-structure/monorepo-multi-stack`). A stage is an isolated
copy of a stack with its own state and names (`alchemy.run/environments/stages`),
so `sandbox` and `production` are two stages of one program, and a developer
or a worktree gets its own with no configuration
(`alchemy.run/environments/worktrees`).

### Cloudflare

| Today (Pulumi)                                                             | Alchemy resource                                                              | Note                                                                                                                                                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Zone`, `ZoneSetting`, `ZoneDnssec`                                        | `Cloudflare.Zone`, `Zone.Setting`, `DNS.Dnssec`                               | Existing resources are taken over with `--adopt` or `Alchemy.adopt(true)` (`alchemy.run/cli/adopting-resources`)                                                           |
| `DnsRecord` (16)                                                           | `Cloudflare.DNS.Record`, `RecordList`                                         |                                                                                                                                                                            |
| `Ruleset` (4), `UrlNormalizationSettings`                                  | `Cloudflare.Ruleset`, `UrlNormalization`                                      | The short-link rewrite and HSTS stay in code                                                                                                                               |
| `ZeroTrustTunnelCloudflared`                                               | `Cloudflare.Tunnel`, `Tunnel.Configuration`, `Tunnel.HostnameRoute`           | The ingress rules become a resource, so the path lists kept in step by hand in Pulumi, Ansible and a test come from one place (`alchemy.run/cloudflare/networking/tunnel`) |
| `ZeroTrustAccessApplication`, `Policy`, `IdentityProvider`, `ServiceToken` | `Cloudflare.Access.Application`, `Policy`, `IdentityProvider`, `ServiceToken` | The Google provider, made in the dashboard today, can be adopted                                                                                                           |
| `R2Bucket`, `R2BucketCors`, `R2BucketLifecycle`, `R2BucketLock`            | `Cloudflare.R2.Bucket`                                                        | CORS, lifecycle and lock options: to check. `media-cors` goes if the bucket carries the rule                                                                               |
| `AccountToken`                                                             | `Cloudflare.ApiToken.AccountApiToken`                                         |                                                                                                                                                                            |
| `EmailRoutingRule` (6)                                                     | `Cloudflare.Email.Rule`, `Address`, `Routing`                                 |                                                                                                                                                                            |
| Turnstile widget (dashboard)                                               | `Cloudflare.Turnstile.Widget`                                                 | Its site key and secret become outputs bound into the server                                                                                                               |
| State in the R2 bucket `peal-infra-state`, a passphrase                    | `Cloudflare.state()`                                                          | A Worker with a Durable Object, encrypted at rest, its key in the account's Secrets Store (`alchemy.run/state-store`). The bucket and the passphrase are retired           |
| `scripts/cloudflare_from_pulumi.py`                                        | Stack outputs read through the typed handle                                   |                                                                                                                                                                            |

### The server's host and its containers

Alchemy reaches a server's Docker engine through a context over SSH and runs
every command there (`alchemy.run/docker/engines-and-contexts`). SSH already
goes through the tunnel, so no port opens.

| Today                                                                            | Alchemy resource                                                                                                                                                                                                                       | Note                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker Compose on the server, the `peal-compose` wrapper, release folders        | `Docker.Context` (`ssh://`), `Docker.Swarm` on the one node, `Docker.Service` per container                                                                                                                                            | A rollout is `docker service update` with `updateConfig`, health checks and automatic rollback (`alchemy.run/docker/services`)                                                                                                                                                                                  |
| `postgres` service, its volume, its network, the `peal_server` role and password | `Docker.Image` from `postgres.Dockerfile` (pgBackRest must stay in the image), `Docker.Volume` with `RemovalPolicy.retain()`, an overlay `Docker.Network`, `Docker.Service` pinned to the node, the password from `Alchemy.makeRandom` | `ClusterDocker.Database` is the short form: stock Postgres on a volume. Alchemy's own page says it suits development and small clusters and points to `Cluster.Database.fromUrl` for more (`alchemy.run/cluster/databases`). With backups needed, Peal declares the pieces itself and gives the cluster the URL |
| The server image (`server.Dockerfile`: Bun, sharp's runtime, a static ffprobe)   | `Docker.Service` with `main: import.meta.url` on a base image that carries sharp's libraries and ffprobe                                                                                                                               | Alchemy bundles the program and builds the image, tagged by a hash of the bundle, so an unchanged deploy builds nothing (`alchemy.run/docker/effectful-services`). The Dockerfile shrinks to the base image                                                                                                     |
| One server process running every job (`SingleRunner`)                            | `ClusterDocker.SwarmPool` of runners, and the Api service beside it                                                                                                                                                                    | The Api reaches the pool through its gateway and needs no database access (`alchemy.run/cluster/pools`)                                                                                                                                                                                                         |
| `web` (Next standalone), `blog`, `docs` server                                   | `Docker.Image` from each Dockerfile, `Docker.Service`                                                                                                                                                                                  |                                                                                                                                                                                                                                                                                                                 |
| `static` (site and docs on nginx)                                                | `Docker.Service`, or `Cloudflare.Website.StaticSite` / `Website.Astro`                                                                                                                                                                 | Serving the static sites from Cloudflare removes the nginx container and one of the three places HSTS is kept. See "Still open"                                                                                                                                                                                 |
| `cloudflared` as a systemd unit, its role                                        | `Docker.Service` running cloudflared with the tunnel's token as an output of `Cloudflare.Tunnel`                                                                                                                                       | The token no longer travels through a script                                                                                                                                                                                                                                                                    |
| Images built on the operator's machine, `docker save`, copy, `docker load`       | Built on the server's engine by default; or `Docker.Image` pushed to a registry                                                                                                                                                        | See "Still open"                                                                                                                                                                                                                                                                                                |
| Migrations applied at start under an advisory lock                               | Unchanged for the projections (the cluster's Postgres is not reachable at deploy time). `@alchemy.run/sql/Migrations` applies them at deploy where the database is reachable                                                           |                                                                                                                                                                                                                                                                                                                 |
| `stop_grace_period`, read-only root, no new privileges, digests                  | `stopGracePeriod`, `readOnlyRootFs`, the security options of `alchemy.run/docker/limits-and-security`, `Docker.RemoteImage` pinned by digest                                                                                           |                                                                                                                                                                                                                                                                                                                 |

### Telemetry

OpenTelemetry export is built into every Alchemy runtime: the exporter is a
Layer (`alchemy.run/infrastructure-as-effects/telemetry`), and the receiving
end is declared in the same stack (`alchemy.run/testing/observability`).

| Today                                                                        | With Alchemy                                                                                                                                       | Note                                                                                                                             |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/observability.ts`, its OTLP exporters                               | `Alchemy.Telemetry.layerOtlp({ url })` on the Api service and the pool                                                                             | Every signal carries `alchemy.stack` and `alchemy.stage`                                                                         |
| Custom sampling (`trace-sampling.ts`, `sampled-span.ts`)                     | `Alchemy.Telemetry.layer` with Peal's own `Tracer`                                                                                                 | A custom Layer replaces the built-in tracer                                                                                      |
| The collector, Loki, Tempo, Prometheus, Grafana in Compose                   | `Docker.RemoteImage` by digest, `Docker.Volume`, `Docker.Service` each, on an internal network                                                     | Their configuration files travel in a small image built with `Docker.Image`, or as host mounts                                   |
| Grafana's dashboards, alert rules and contact points, provisioned from files | The same files in that image; or a provider of Peal's own over the Grafana SDK in `alchemy-run/distilled`                                          | Alchemy has no Grafana package. A custom provider is the documented route (`alchemy.run/infrastructure-as-code/custom-provider`) |
| Automatic spans                                                              | `Domain.send`, `Domain.decide`, policies, projections and sagas are traced, with a correlation id across them (`alchemy.run/domain/observability`) | Checked locally on this branch for two models. The pool's runners get no telemetry by themselves: Peal's wiring provides it      |
| 85 metric names, the alert rules that read them                              | Ported with each context                                                                                                                           | Never alert on spans, which are sampled                                                                                          |

### Secrets, settings and credentials

| Today                                                                                                             | With Alchemy                                                                                                                                                           | Note                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 141 names in the server's `environment:` block, `secrets.env`, `credentials.env`                                  | `Config` read while a service is constructed is bound into it at deploy, always as a secret (`alchemy.run/environments/secrets`)                                       | A `Config` read only inside a request handler is never bound: read it in the outer `Effect.gen`                                                                         |
| Secrets generated on the server by `peal_runtime`                                                                 | `Alchemy.makeRandom`, generated once and kept in the stack's encrypted state                                                                                           | This contradicts today's rule that secrets never leave the server. See "Starting points"                                                                                |
| Credentials from an Ansible vault                                                                                 | The stack's `secrets` list: `.env` files, the process environment, or a secrets manager, per stage (`alchemy.run/environments/secret-providers`)                       | Alchemy has providers for three managers, none for the one Peal uses. The process environment, filled from the password manager's CLI, works today                      |
| Stripe's products, prices, meters, portal, tax settings, webhook endpoint (dashboard and scripts)                 | `Stripe.Product`, `Price`, `BillingMeter`, `BillingPortalConfiguration`, `TaxSettings`, `WebhookEndpoint`, `CreditGrant`, `PromotionCode`                              | The sandbox stage uses Stripe's sandbox. `Stripe.consumeEvents` verifies each event and hands it to a handler that sends a command                                      |
| GitHub's ruleset, environments, Actions secrets and variables (by hand)                                           | `@alchemy.run/github`: repository settings, Actions secrets and variables, environments (`alchemy.run/github`)                                                         |                                                                                                                                                                         |
| The servers at the hosting company (made by hand)                                                                 | A provider of Peal's own over `@distilled.cloud/scaleway`: `createServer`, `setServerUserData` for the first boot, security groups and their rules, addresses, volumes | The SDK is generated from the company's published API descriptions and is not on npm yet. Creating a server is a paid resource: it needs the owner's approval each time |
| Grafana's dashboards, alert rules, contact points and data sources (files)                                        | A provider over `@distilled.cloud/grafana`                                                                                                                             | Dashboards become resources reviewed in a pull request                                                                                                                  |
| PostHog: the project's settings, its dashboards and insights (by hand); the server's hand-written delivery client | `@distilled.cloud/posthog`: resources for what is configured, and the run-time client for the events the server sends                                                  | Events stay ids, enums and counts only                                                                                                                                  |
| Resend's domain and key, Slack's webhooks (by hand); the server's hand-written clients for Stripe and Resend      | `@distilled.cloud/resend`, `@distilled.cloud/slack`, `@distilled.cloud/stripe`                                                                                         | The same SDK serves the stack and the running server                                                                                                                    |

### Development, tests and CI

| Today                                                 | With Alchemy                                                                                                                                                                                                                                    | Note                                                                                                             |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `compose.yaml` and `nx run peal-docker:up`            | `alchemy dev` on the local engine: the same `App` stack with `Alchemy.ALCHEMY_DEV`, plus SeaweedFS, Mailpit and stripe-mock as `Docker.Container` resources (`alchemy.run/docker/local-services`, `alchemy.run/environments/local-development`) | One stage per worktree replaces `COMPOSE_PROJECT_NAME` and the port overrides                                    |
| Server tests against a shared Postgres, in shards     | Stories run each model in memory; the Apis are tested in process; store suites run against memory and Postgres; `@alchemy.run/test` deploys a stack once per suite for the rest (`alchemy.run/testing`)                                         | `test/durations.json` and the shard sequencer go                                                                 |
| `peal-e2e` starting the server and the web app itself | The suite deploys the `App` stack to its own stage, then drives it                                                                                                                                                                              |                                                                                                                  |
| A release run by hand with Ansible                    | `alchemy deploy --stage sandbox`, then `--stage production`, from the operator's machine over the same SSH access                                                                                                                               | `alchemy plan` is the preview. Deploying from CI would put a server credential in GitHub, which the rules refuse |
| Roll back by releasing the previous commit            | The same: deploy the previous commit. A failed rollout rolls itself back                                                                                                                                                                        |                                                                                                                  |

## Alchemy Domain: the server

### Patterns

The old server has 18 Effect Workflows, 45 crons, 2 cluster entities and 127
tables in 16 schemas. The same few patterns recur across its contexts, and
each has a building block.

| Pattern in the old server                                                               | Building block                                                                                                                                  | Page                                                      |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A use case in `application/`                                                            | A command and the aggregate's `decide`, with a `reply`                                                                                          | `domain/command`, `domain/aggregate`                      |
| A rule over several rows, held by an advisory lock or one transaction                   | A decision across aggregate instances, committed on all or none                                                                                 | `domain/decision`                                         |
| A value unique across a workspace (a slug, an idempotency key, a duplicate fingerprint) | An aggregate keyed by the value, decided with what it is for                                                                                    | `domain/unique-values`                                    |
| "Save the rows and start the workflow in one transaction" (`TransactionRunner`)         | Events, state and reply commit together; a policy or saga starts from the event, at least once                                                  | `domain/policy`, `domain/effect-cluster`                  |
| An Effect Workflow                                                                      | A saga, on Effect Cluster's workflow engine, with steps that undo earlier ones                                                                  | `domain/saga`                                             |
| A call journal written before a platform is called, so nothing is sent twice            | An event recorded before the call, the call in a saga step through an external system, then the event that confirms it or leaves it unconfirmed | `domain/external-system`                                  |
| A cron that scans for what is due                                                       | A scheduled command on the aggregate concerned: no scan                                                                                         | `domain/deadlines`                                        |
| A retention cron                                                                        | A deadline, then a rewrite that deletes the instance (done for audit logs)                                                                      | `domain/rewrite`                                          |
| A cron that reads every channel on a platform                                           | `Cluster.Cron` for the sweep, or a recurring deadline per channel                                                                               | `cluster/crons`                                           |
| The channel and ad gates                                                                | `Cluster.Entity` on the same pool; an aggregate instance already takes one command at a time                                                    | `cluster/entities`                                        |
| A meter claimed in the caller's transaction                                             | A command to the billing model before anything is spent, its id derived from the caller's, given back by the saga's undo step                   | `domain/saga`                                             |
| The webhook outbox, `Notify`, reactions of other contexts                               | Policies over the events                                                                                                                        | `domain/policy`                                           |
| Erasure through 17 records ports in one transaction                                     | A saga that runs a rewrite on each aggregate, plus sealed values for personal text                                                              | `domain/erasing-personal-data`, `domain/crypto-shredding` |
| An idempotency key per endpoint, each with a table                                      | The command id: the public API passes the key as `commandId`, and receipts are kept 30 days by default                                          | `domain/command`, `domain/effect-cluster`                 |
| Lists, search and reports over SQL                                                      | A projection into a Drizzle store, read by a query                                                                                              | `domain/projection`, `domain/query`                       |
| One row read by key                                                                     | A view                                                                                                                                          | `domain/view`                                             |
| A log that grows for ever                                                               | An aggregate per period, removed or compacted when it closes                                                                                    | `domain/closing-the-books`, `domain/compaction`           |
| Persisted workflow tags and payloads                                                    | Events and command names are the persisted contract; a view that changes bumps its version; a mistake in history is corrected or rewritten      | `domain/correcting-mistakes`, `domain/rewrite`            |
| Authentication: bearer first, then the cookie, the workspace from a header              | The `Session` RPC middleware, declared in `shared`, implemented in the server over Better Auth                                                  | `domain/sessions`, `domain/better-auth`                   |
| The activity log, the legal journal and the staff audit log written by middleware       | The `Audited` middleware (built), and policies                                                                                                  |                                                           |
| Staff reads and actions                                                                 | A `StaffApi` on each model: staff are an audience, not a context                                                                                | `domain/api`                                              |
| The web app polling every 30 or 60 seconds                                              | Live views over a WebSocket (`Domain.protocolWebSocket`)                                                                                        | `domain/api`                                              |
| The agent's 46 tools called in process                                                  | An `AI.Process` whose prose mentions commands and views, hosted on the cluster beside the models                                                | `ai/domain`, `ai/effect-cluster`                          |

Three things have no building block and need care:

- **State kept in one process.** The rate-limit policy cache, the MCP
  sessions, the assistant's concurrency slots, the visitor limits of review
  links, the ads listing budgets and the analytics cursor live in the old
  server's memory. A pool has several runners, so each needs a home: an
  aggregate, an entity or a store.
- **Facts collected from platforms.** Analytics snapshots, inbox comments,
  messages and reviews, and ad reads are not decisions, and they are the
  largest tables. Recording each as an event costs rows: about 6 in
  `alchemy_domain_objects` per counted click, measured on this branch. The
  starting point is a plain table behind a port (see "Starting points").
- **The rate limit.** One upsert per request. It stays a plain store behind
  a middleware.

### Models

One package per `Domain.Model`: that is Alchemy's rule, and a model is a
bounded context (`alchemy.run/domain/model`). Its two tests decide the
boundaries: every word has one meaning inside, and the model enforces its
rules without asking another. The old folders are the starting point, with
three changes the inventory supports: approvals join publishing, because
approving and releasing a post is one decision; staff becomes an Api on each
model; activity splits into the audit logs and a rate-limit store.

| Old context                                                        | Model                             | What it holds today                                            | Hard part                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shortlinks`                                                       | `ShortLinks` (done)               | 3 tables, 2 crons                                              | The redirect is the hot path: a pool of its own later                                                                                                                                                                                                                  |
| `activity` (log)                                                   | `AuditLogs` (done)                | 3 tables                                                       | Staff commands, reads and sign-ins are not recorded yet                                                                                                                                                                                                                |
| `activity` (rate limit)                                            | none: a store behind a middleware | One upsert per request                                         | Needs billing's standing for the free tier                                                                                                                                                                                                                             |
| `workspace`                                                        | `Access` (hosted)                 | 14 lifecycles, 27 tables of which 20 are Better Auth's         | Better Auth owns most transitions on its own pool; membership, bans and two-step are read fresh on every request                                                                                                                                                       |
| `staff`                                                            | none: `StaffApi` on each model    | The console's reads and actions, 1 table                       | Its audit event is written before the action                                                                                                                                                                                                                           |
| `billing`                                                          | `Billing` (hosted)                | 12 lifecycles, 20 tables, 7 crons                              | Entitlements come only from Stripe's events, ordered by event time; allowances are pooled per billing account                                                                                                                                                          |
| `channels`                                                         | `SocialAccounts` (hosted)         | 4 lifecycles, 6 tables, 4 crons, the gate (25 calls)           | Rotating refresh tokens work once: renewal cannot be interrupted between the platform's answer and the save. Adding or removing a channel moves billing's count and other models' data                                                                                 |
| `media`                                                            | `Media` (hosted)                  | 1 lifecycle, 4 tables, 4 crons                                 | The bucket is a second store outside any commit; the sweeps delete only while a marker matches the database                                                                                                                                                            |
| `publishing` with `feeds`, `follow-ups`, `recycling`, and `review` | `Publishing` (hosted)             | 14 lifecycles, 5 workflows, 6 crons, 23 tables                 | Scheduling is one transaction in a fixed lock order: key, queue slot, approval, allowance, post, fingerprint, job, webhook event. Nothing is ever sent twice: an unanswered call ends unconfirmed, never resent. 24 failure reasons and every stored name are contract |
| `articles`                                                         | `Articles`                        | 2 lifecycles, 1 workflow, 3 tables                             | Its own call journal and lock; a lost answer is searched for on the site                                                                                                                                                                                               |
| `engagement`                                                       | `Inbox`                           | 13 lifecycles, 5 workflows, 7 crons, 16 tables                 | Sending once rests on a journal row, a meter claim and a job in one transaction. Retention differs by platform, and only a complete read may delete. Other people's text never enters a job's payload                                                                  |
| `analytics`                                                        | `Analytics`                       | 2 lifecycles, 3 crons, 6 tables                                | Progress is a column and a cursor in memory; a reading and its snapshot are one statement                                                                                                                                                                              |
| `ads`                                                              | `Ads`                             | 7 lifecycles, 1 workflow, 3 crons, the gate, 12 tables         | Money: the ceiling check, the boost and the job are one transaction under a lock per account; a lost answer on a spending call leaves the boost unconfirmed for a person                                                                                               |
| `webhooks`                                                         | `Webhooks`                        | 4 lifecycles, 1 workflow, 1 cron, 4 tables                     | Every emitter writes its event in its own transaction today                                                                                                                                                                                                            |
| `notifications`                                                    | `Notifications`                   | 6 lifecycles, 2 workflows, 1 cron, 3 tables                    | About ten contexts call it inside their transaction; sending once ever depends on keys never purged                                                                                                                                                                    |
| `legal`                                                            | `Legal`                           | 3 lifecycles, 1 cron, 3 tables                                 | Written inside the account closure, and kept after the account is gone                                                                                                                                                                                                 |
| `assistant`                                                        | `Assistant`                       | 4 lifecycles, 2 workflows, 10 tables                           | Three quota regimes chosen per request                                                                                                                                                                                                                                 |
| `agent`                                                            | `AI.Process` and a small model    | 5 lifecycles, 1 cron, 3 tables                                 | A run is a stream held by one request for 150 seconds, not a durable job                                                                                                                                                                                               |
| `shared`                                                           | `peal-domain/shared`              | Ids, permissions, plans and meters, platforms, wall-clock time | Keep it small: what only one model names moves to that model                                                                                                                                                                                                           |

Several models cost something one model would not: a reaction that crosses
models is a policy that sends a command to the other model's internal Api,
with an id derived from the event so it applies once. The inventory counts
about ten emitters of webhook events, ten callers of notifications, 17
records ports for erasure, six callers of the meters and three models that
react to a channel changing hands. One `Peal` model would make each of these
a policy or a decision inside it. The fifteen are the starting point (see "Starting points").

### What stays hand-written in the server

- The platform adapters (fifteen platforms for posts, the ad networks, the
  sites): each becomes the Layer of an external system. This is the largest
  body of code, and it ports nearly as it is. Later they sit on SDKs of
  Peal's own, generated from each platform's API description as the
  `@distilled.cloud` SDKs are, so an adapter stops carrying a hand-written
  client.
- The public API's answers: request ids, the version and deprecation
  headers, body limits, refused path spellings, the error envelope.
- Media probing (sharp, ffprobe, the PDF parser) and presigned uploads.
- Emails (`peal-emails`), product analytics, the support chat's identity.

## The clients

| Today                                                             | With Alchemy                                                                                                  | Note                                                                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `peal-web`: `AtomHttpApi` over the contract in 553 files, polling | Each model's Api as a typed client (`Api.layerClient`) inside the app's atoms, live views in place of polling | Alchemy has adapters for two UI libraries and none for React atoms: the client is plain Effect, which atoms run. The cookie, the origin check and the `/api/*` forward stay   |
| `peal-cli`: 52 hand-written command files                         | `toCli` over the Apis, one group per model                                                                    | The device sign-in, the credential file, `doctor` and file uploads are carried over. `toCli` prints JSON receipts: the aligned prose output must be rebuilt on top or dropped |
| The MCP endpoint: 146 hand-written tools                          | `toMcp` with `expose` lists; a tool is `<api>_<name>_<operation>`                                             | Its sessions lived in memory                                                                                                                                                  |
| The web app's agent                                               | An `AI.Process` on the cluster                                                                                | Approvals become commands the person sends                                                                                                                                    |
| `peal-sdk`: eight SDKs                                            | One TypeScript SDK generated from `peal-contract`'s OpenAPI document                                          |                                                                                                                                                                               |
| `peal-docs`' API reference                                        | Rendered from the same document                                                                               |                                                                                                                                                                               |
| `peal-load`                                                       | k6 against a deployed stage                                                                                   |                                                                                                                                                                               |

## What Alchemy does not cover

- **Inside the server's operating system, after its first boot.** The
  hosting company's API makes the server, its firewall rules and its disks,
  and runs a script at first boot. What changes on a running host later
  (a package upgrade policy, a new administrator's key, a failed disk) has
  no resource: either the server is replaced by a new one made from the new
  script, or a small Ansible project stays for it.
- **Backups.** pgBackRest, its schedule, the copy and the restore runbooks
  have no resource. They stay as they are until they move into a container
  of the `App` stack.
- **Product code.** The platform adapters, the emails, the web app's pages.

## What is deleted

Done on this branch:

- `packages/peal-server`, `packages/peal-contract` and `packages/peal-cli`
  as they were: the layers, the 19 containers, the hand-written MCP tools
  and commands, the 24 migration folders.
- `packages/peal-sdk`: the eight SDKs, their generators, the compatibility
  check and their release workflows.

When the stacks exist:

- `packages/peal-stacks/pulumi`, its state bucket and passphrase.
- `compose.production.yaml`, `compose.yaml`, the `peal-compose` wrapper and
  the release folders on the servers.
- The roles `peal_release`, `peal_runtime`, `cloudflared` and `uptime`, and
  `release.yml`; then `system`, `ssh`, `docker` and `firewall`, once the
  servers are made by the `Servers` stack.
- `server.Dockerfile` as a release image.
- The three hand-kept copies of the tunnel's path lists.

## Rules of `AGENTS.md` to rewrite

| Rule today                                                   | What changes                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Servers change only through the playbooks                    | Containers change through `alchemy deploy`; the playbooks keep the operating system                     |
| Secrets are generated on the server and never copied         | Alchemy generates them and keeps them in its encrypted state, the starting point accepted on 2026-11-30 |
| Cloudflare changes only through Pulumi, with a preview first | Through the stacks, with `alchemy plan` first                                                           |
| The server's layers, containers and `#context/layer` imports | Package boundaries: a model imports only the domain framework, Effect and `shared`                      |
| Workflow tags and cron names are persisted contract          | Event, command and model names are                                                                      |
| A contract change regenerates eight SDKs                     | One generated SDK                                                                                       |
| Self-hosters run two compose files                           | `alchemy deploy` to the self-hoster's Docker engine                                                     |

## Open decisions

### Starting points

Accepted on 2026-11-30 as where the work starts, to refine as it shows.

| Subject                        | Starting point                                                    | What would change it                                                                                                                                                                   |
| ------------------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How many models                | About fifteen, as the table in "Models"                           | The cost of reactions that cross models, once two or three models are wired together; one model would remove them but needs unique names for several hundred declarations and one pool |
| Where secrets are born         | In Alchemy's state: `Alchemy.makeRandom`, bound into the services | A requirement that a secret never leaves the server                                                                                                                                    |
| Postgres                       | Its own container with pgBackRest, declared as resources          | Load, or the wish to stop running backups: a managed database, which is a paid resource                                                                                                |
| Tokens of connected accounts   | Out of the event log, in an encrypted store behind a port         |                                                                                                                                                                                        |
| Facts collected from platforms | A plain table behind a port, written by the collector             | A need to replay them into new views                                                                                                                                                   |
| The servers                    | Resources, through a provider over the hosting company's SDK      |                                                                                                                                                                                        |
| Self-hosting                   | `alchemy deploy` to the self-hoster's Docker engine               | Demand for a compose file                                                                                                                                                              |
| Licence                        | Apache-2.0 everywhere                                             |                                                                                                                                                                                        |

### Still open

1. **Where images are built.** On the server's engine, which Alchemy does by
   default on a one-node swarm and which loads the production server during
   a deploy; or on the operator's machine, pushed to a registry the server
   pulls from.
2. **The static sites.** The nginx container, or Cloudflare's static assets.
3. **Lint for the packages built on Alchemy.** They are outside Peal's lint
   and format rules, so nothing checks their style. Alchemy's own
   repository has a lint and format configuration that could be taken as it
   is.
4. **A running host after its first boot.** Replace the server, or keep a
   small Ansible project (see "What Alchemy does not cover").

## Order of work

1. This replacement, and CI green for what remains.
2. The local `App` stack: Postgres, the pool, the Api, telemetry, mail and
   storage with `alchemy dev`, so every later step runs on it.
3. `Access` with Better Auth and the real `Session`, replacing the
   header that names the actor.
4. `Billing`, then `SocialAccounts` and `Media`, then `Publishing`, with the web
   app's pages following each model.
5. `Inbox`, `Analytics`, `Ads`, `Articles`, then `Webhooks`,
   `Notifications`, `Legal`, `Assistant` and the agent.
6. The `Account` and `Environment` stacks, adopting what Pulumi made, then
   the `App` stack on the sandbox.
7. The command line, the MCP server's full tool list, the SDK, the docs.
8. Import of existing data, the restore drill, then production.

## State of the branch

### Cloudflare

Applied on 2026-11-30. The `Account` stack and both stages of the
`Environment` stack (`sandbox`, `production`) adopted every resource the
Pulumi project made: Alchemy's state, in Cloudflare's state store, now owns
them, and each stage plans "no changes". DNS and HTTPS answers were the same
before and after each deploy.

- Pulumi's stacks still exist and must never be applied again. Removing them
  (`stack rm --force`, which deletes nothing at Cloudflare) is the last step.
- Each bucket has a new key, made at adoption and held only in Alchemy's
  state. The servers still use the old keys.
- `drift` reports the tunnel on both stages: the code declares its
  configuration as held at Cloudflare, and the tunnels are still configured
  on the servers. It stays until the ingress moves to `Tunnel.Configuration`.
- The deploy credential is an OAuth grant in the Alchemy profile `peal`. The
  three secret settings of the account stack are still read from Pulumi's
  encrypted configuration and need a home of their own.

### The server

`peal-server` hosts seven models, each wired to the others through ports,
with sign-in on Better Auth. One flow is proven in memory, on Postgres and
against the local server: a person signs up, creates a workspace and issues
a key, connects an account on a fake platform, uploads an image, schedules a
post with it, the post is published once, the month's usage shows it and
the audit log shows each command; and with the platform's answer lost, the
target ends unconfirmed and nothing is sent twice.

| Model            | Package                       | What it covers                                                                                                                                                                                                     | Stories |
| ---------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `ShortLinks`     | `peal-domain/short-links`     | Links, clicks by day, each workspace's default                                                                                                                                                                     | 13      |
| `AuditLogs`      | `peal-domain/audit-logs`      | Each member command, kept 90 days                                                                                                                                                                                  | 9       |
| `Access`         | `peal-domain/access`          | Workspaces with a unique slug, members, roles, invitations, the two-step policy, API keys                                                                                                                          | 39      |
| `Billing`        | `peal-domain/billing`         | The customer and its standing, the month's book, claims of usage, places for connected accounts, limits                                                                                                            | 46      |
| `SocialAccounts` | `peal-domain/social-accounts` | The connected account and its token outcomes, sign-ins and choices, connect links, moves                                                                                                                           | 50      |
| `Media`          | `peal-domain/media`           | The upload lifecycle, storage room, holds, deletion                                                                                                                                                                | 40      |
| `Publishing`     | `peal-domain/publishing`      | Posts and targets, scheduling as one decision, sending once, approvals, per-platform rules, queues, tags, signatures and account sets, changes to a live post, feeds, recycling, follow-ups, review links, imports | 312     |

Sign-in: `@alchemy.run/better-auth` on its Drizzle layer, in the Postgres
schema `auth`; the password with email confirmation and reset, Google, one
OpenID Connect provider, sign-up by invitation, the captcha, two-step
verification; OAuth with the device grant, which `peal login` uses, and
registration of MCP clients. Partner keys are not built.

What is real behind each port and what is not: the token store (encrypted
table), pricing (the rate card), places, allowances and holds are real; the
bucket is S3's API through the `@distilled.cloud` SDK, or memory; the gate
runs in one process; the payment provider, the file probe and every
platform are stand-ins.

### Models written, not hosted

Pure domain packages covered by stories in memory, with no store, no
adapter and no surface yet.

| Model           | Package                     | What its slice covers                                                                                                     | Stories |
| --------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------- |
| `Inbox`         | `peal-domain/inbox`         | Comments under published posts, replies sent once, automations, replies to reviews. Not direct messages                   | 96      |
| `Analytics`     | `peal-domain/analytics`     | Tracked posts and accounts, refreshes by deadline, reconnection within a week, metered reads, three report queries        | 52      |
| `Ads`           | `peal-domain/ads`           | The ceiling and the boost decided together, placement with every crash point, connections, what is read from the networks | 82      |
| `Articles`      | `peal-domain/articles`      | The article and its call journal, sending once to a site, update and unpublish                                            | 82      |
| `Webhooks`      | `peal-domain/webhooks`      | Endpoints, events, deliveries with retries, resends, retention                                                            | 89      |
| `Notifications` | `peal-domain/notifications` | Notices told once, preferences, email delivery in batches, the weekly digest, the welcome                                 | 60      |
| `Legal`         | `peal-domain/legal`         | Holds kept after an account closes, the connection journal, requests from authorities                                     | 23      |
| `Assistant`     | `peal-domain/assistant`     | Requests to a model with their three quota regimes, providers, video and slideshow generations                            | 33      |
| `Agent`         | `peal-domain/agent`         | Conversations, approvals a session asks of a person, skills                                                               | 26      |

Three of them publish the one command every other model sends them, each
with an id derived from the event that caused it: `PublishEvent` (webhooks,
with the public catalogue of 38 event types and the event each comes from),
`IssueNotice` (notifications, with its 32 kinds) and `PlaceHold` (legal).
None of the policies that send them is written yet.

### Stacks and outside services

- `peal-stacks/app` declares every container production runs (the tunnel's
  connector, the site and the docs, the docs server, the blog, the telemetry
  stack) and development's services (mail, the S3 store, the payment mock),
  with one typed record of settings per kind of stage. Its base image
  carries what media probing needs. Its runners now export their spans
  under the request's trace. Deployed on a developer's Docker engine with
  all seven models: the drive script passes, a sign-up's confirmation mail
  reaches the mail catcher, an object written to the S3 store reads back,
  a trace has one root and no orphan span, a second deploy changes
  nothing, and a destroy leaves nothing. The end-to-end flow passes 15 of
  its 21 checks there: the fake platform and the stand-in file probe keep
  their state in one process, and the stack runs three. Not deployed to a
  server.
- `peal-stacks/servers` looks the existing dedicated servers up through the
  hosting company's SDK and gives the App stack their address. It creates
  and reinstalls nothing. Not run against the real account.
- `peal-stacks/providers` holds Peal's own providers over the
  `@distilled.cloud` SDKs: a Grafana data source (proven against a real
  Grafana), PostHog's project settings and Resend's domain and key (tested
  against local fakes, not the real accounts). The server sends mail through
  Resend's SDK or SMTP behind one port, and product events through PostHog's.

### What the wave showed

- **`@alchemy.run/ai` cannot be installed** at the pinned commit: its
  packages are not served by the preview registry. The agent and the
  writing assistant's processes are designed, not built.
- **The prover does not finish on Peal's decisions.** On the post and on the
  ads ceiling it ran ten to fifteen minutes without an answer, or could not
  read the code. The rules "a call that started is never started again" and
  "a ceiling is never passed" rest on stories and one property test.
- **Deadlines scale by what is pending.** One expiry deadline per tracked
  post would leave about 18 million pending at 10,000 workspaces: analytics'
  retention must become a book per month before it is hosted.
- **SDK gaps.** The Grafana SDK cannot write dashboards, folders or alert
  rules, so those stay provisioning files; the PostHog SDK has no capture
  call, modelled in Peal's code for now.
- **Stories.** After a compaction or a rewrite in the same step, a story
  does not see the stream's next event; a view's authorization is not run by
  a story, so it needs tests at the Api.
- **`peal-contract` carries fewer borrowed files:** the post text rules moved
  into the publishing model. The rate card, the platform list and the
  data-processing registry remain.

### To confirm

Choices made while building that are the owner's to confirm. Each is
recorded with its reasons in the reports kept beside the inventories.

- **Three words.** A wider comparison (34 scheduling APIs, 17 platforms, 15
  developer platforms) found no word used by two thirds of the field. The
  connected account: "account" 53% (bare 35%, "social account" 18%),
  "profile" 24%, "channel" 9%; the research recommends `SocialAccount`.
  The container: "workspace" leads at the level that owns accounts and
  posts; keep it. Who pays: no public word; keep `Customer` inside billing.
- **Names chosen in the models:** `Access`, `Inbox` with `Thread` and
  `Automation`, `Notice` inside `Notifications`, `Customer`, "spend cap" for
  billing's limit and "ceiling" for the ads', `Asset`, track and refresh in
  analytics.
- **What became asynchronous:** connecting an account, completing an upload,
  a reply refused by billing, an article's update, telling webhooks and
  notifications.
- **Differences from the old behaviour:** a scheduled post or article is
  unscheduled before it is edited; several accounts picked together are
  admitted one by one; a returned claim lowers the month it was counted on;
  one ads ceiling per account at its network, held by one workspace.
- **Better Auth** keeps a small connection pool of its own to the same
  database; confirmation links are posted by the web app, never acted on by
  a GET.
- **Legal pages:** four sentences now name Apache-2.0, in both languages.

### Parked

A parked check is switched off in one named place and comes back when the
thing it needs exists again.

| What                                                                                                | Where it is parked                                                                                                                                                           | Why                                                         | What brings it back                                                                           |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `peal-web`, `peal-e2e`, `peal-load`: typegen, typecheck, test, build                                | The Nx tag `parked` in each `project.json`; the root scripts and CI's test job pass `--exclude=tag:parked`                                                                   | They call the old server and the old contract               | Porting each, then removing its tag                                                           |
| Lint and format of those three                                                                      | `parked` in `oxfmt.config.ts` for the format, and `"**"` in each package's own `oxlint.config.ts` for the lint, since a nested lint config does not inherit the root's paths | Same                                                        | Same                                                                                          |
| CI's end-to-end job                                                                                 | `parked` in `scripts/ci-plan.ts`                                                                                                                                             | Needs the web app and a server that serves it               | `peal-web` and `peal-e2e` ported                                                              |
| `peal-docker`: the test that `server.Dockerfile` ships every package the server depends on          | `parked` in `packages/peal-docker/vitest.config.ts`                                                                                                                          | The Dockerfile builds the old server                        | The `App` stack replacing the Dockerfile                                                      |
| Ansible: the test that the sandbox lets through every address the platforms call                    | `--deselect` in `packages/peal-stacks/ansible/pyproject.toml`                                                                                                                | It runs a script of the old server                          | The platforms' callbacks ported                                                               |
| Ansible: the test that the tunnel takes the codes the server issues                                 | Same file                                                                                                                                                                    | It reads the old server's short-code file                   | Pointing it at `peal-domain/short-links/src/Link/Link.id.ts`, or the release moved to Alchemy |
| Ansible: the two tests that the release migrates the server's database                              | Same file                                                                                                                                                                    | They apply the old server's migrations                      | The release moved to Alchemy                                                                  |
| `peal-ui`: two tests of the properties the site sends                                               | `parked` in `packages/peal-ui/vitest.config.ts`                                                                                                                              | They read the old server's list of product events           | Product events ported                                                                         |
| `peal-site`: `test/snippets.test.ts`                                                                | `parked` in `packages/peal-site/vitest.config.ts`                                                                                                                            | It reads the SDKs' folders                                  | The SDK generated from the new contract                                                       |
| `peal-docs`: two tests of the reference's redirects and links, and 258 redirects to reference pages | `packages/peal-docs/scripts/parked.ts`, applied by `scripts/validate.ts` and `scripts/test.ts`                                                                               | The docs describe the old API; the new one has 5 operations | The docs rewritten as contexts are ported, then the wrappers removed                          |

Still describing the old code, untouched: about 40 docs pages (SDK
samples, the command line's build, self-hosting scripts), the site's code
samples, `peal-skills`, and most of `CONTRIBUTING.md`'s "Develop" section.
