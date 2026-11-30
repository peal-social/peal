# Stacks

Peal's stacks: what runs Peal's own instance, one project per folder, each
with its own toolchain, tests and guide. Today Pulumi makes what lives at
Cloudflare, then Ansible configures the servers behind it. Alchemy stacks
are being added beside them, one package per stack, and will replace both:
[`MIGRATION.md`](../../MIGRATION.md) says what replaces what. The two
Cloudflare stacks, `account` and `environment`, are written but not
applied: Pulumi still owns what they declare.

| Folder                                 | Nx project                | What it does                                                                                                                   |
| -------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [`app`](app/AGENTS.md)                 | `peal-stacks-app`         | Peal's server on a Docker swarm, with its Postgres, the cluster's runners and the telemetry stack. Alchemy                     |
| [`account`](account/AGENTS.md)         | `peal-stacks-account`     | What Peal's Cloudflare account holds once: the zones, Access policies, Email Routing. Alchemy, not applied yet                 |
| [`environment`](environment/AGENTS.md) | `peal-stacks-environment` | What the sandbox and production each have at Cloudflare: the tunnel, Access applications, R2 buckets. Alchemy, not applied yet |
| [`ansible`](ansible/README.md)         | `peal-stacks-ansible`     | Configures Peal's servers (production, the sandbox, the uptime server) and releases a commit to them. Python, uv               |
| [`pulumi`](pulumi/README.md)           | `peal-stacks-pulumi`      | Keeps what Peal has at Cloudflare as code: Access, tunnels and their host names, R2 buckets, Email Routing. TypeScript, Bun    |

Self-hosters need none of it: Caddy and Compose are enough (the docs'
self-hosting page, and [`peal-docker`](../peal-docker)).
[`DEPLOYMENT.md`](DEPLOYMENT.md) describes what runs where: the servers,
releases, backups, alerts and the uptime server.
