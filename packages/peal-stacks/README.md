# Stacks

Peal's stacks: what runs Peal's own instance, one project per folder, each
with its own toolchain, tests and guide. Five Alchemy projects have
replaced Pulumi and will replace Ansible, which still configures the
servers: [`MIGRATION.md`](../../MIGRATION.md) says what replaces what. The two Cloudflare stacks, `account` and `environment`, are
applied: they adopted everything Pulumi made, with the Alchemy profile
`peal`. The Pulumi project is frozen and must never be applied again.

| Folder                                 | Nx project                | What it does                                                                                                                                        |
| -------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`app`](app/AGENTS.md)                 | `peal-stacks-app`         | Peal's server on Docker, with its Postgres, the cluster's runners and the telemetry stack, on a developer's machine or a server. Alchemy            |
| [`account`](account/AGENTS.md)         | `peal-stacks-account`     | What Peal's Cloudflare account holds once: the zones, Access policies, Email Routing. Alchemy, applied (stage `peal`)                               |
| [`environment`](environment/AGENTS.md) | `peal-stacks-environment` | What the sandbox and production each have at Cloudflare: the tunnel, Access applications, R2 buckets. Alchemy, applied (`sandbox`, `production`)    |
| [`servers`](servers/AGENTS.md)         | `peal-stacks-servers`     | Peal's two dedicated servers at the hosting company, looked up by host name, with their tags and reverse DNS. Alchemy                               |
| [`providers`](providers/AGENTS.md)     | `peal-stacks-providers`   | Peal's own Alchemy providers for Grafana, PostHog and Resend, over the `@distilled.cloud` SDKs. Alchemy                                             |
| [`ansible`](ansible/README.md)         | `peal-stacks-ansible`     | Configures Peal's servers (production, the sandbox, the uptime server) and releases a commit to them. Python, uv                                    |
| [`pulumi`](pulumi/README.md)           | `peal-stacks-pulumi`      | Frozen: what Pulumi made at Cloudflare, now owned by the `account` and `environment` stacks. Never `pulumi up` again; its stacks stay until retired |

Self-hosters need none of it: Caddy and Compose are enough (the docs'
self-hosting page, and [`peal-docker`](../peal-docker)).
[`DEPLOYMENT.md`](DEPLOYMENT.md) describes what runs where: the servers,
releases, backups, alerts and the uptime server.
