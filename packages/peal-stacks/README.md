# Stacks

Peal's stacks: what runs Peal's own instance, one project per folder, each
with its own toolchain, tests and guide. They are Alchemy projects, applied
with the Alchemy profile `peal`: [`MIGRATION.md`](../../MIGRATION.md) says
what they replaced. The Cloudflare stacks, `account` and `environment`,
adopted everything the Pulumi project made (deleted on 2026-12-02).

| Folder                                                   | Nx project                | What it does                                                                                                                        |
| -------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [`app`](app/AGENTS.md)                                   | `peal-stacks-app`         | Peal's server on Docker, with its Postgres, the cluster's runners and its telemetry collector, on a developer's machine or a server |
| [`account`](account/AGENTS.md)                           | `peal-stacks-account`     | What Peal's Cloudflare account holds once: the zones, Access policies, Email Routing (stage `peal`)                                 |
| [`environment`](environment/AGENTS.md)                   | `peal-stacks-environment` | What the sandbox and production each have at Cloudflare: the tunnels, Access applications, R2 buckets (`sandbox`, `production`)     |
| [`servers`](servers/AGENTS.md)                           | `peal-stacks-servers`     | Peal's two servers, the sandbox's cloud server and production's dedicated one, and their system's configuration over SSH            |
| [`uptime`](uptime/AGENTS.md)                             | `peal-stacks-uptime`      | The uptime monitor and the public status page, on the sandbox's server                                                              |
| [`telemetry`](telemetry/AGENTS.md)                       | `peal-stacks-telemetry`   | What Peal holds at Axiom per stage: datasets, ingest token, notifiers, monitors                                                     |
| [`github`](AGENTS.md#github-peal-stacks-github)          | `peal-stacks-github`      | The Homebrew tap, its branch rule and the repository variables the release workflow reads                                           |
| [`dev`](AGENTS.md#dev-peal-stacks-dev)                   | `peal-stacks-dev`         | The development stack: Postgres, the S3 store, Mailpit and stripe-mock on this machine's engine                                     |
| [`cli-image`](AGENTS.md#cli-image-peal-stacks-cli-image) | `peal-stacks-cli-image`   | The command line's container image on GHCR, pushed by the release workflow                                                          |
| [`providers`](providers/AGENTS.md)                       | `peal-stacks-providers`   | Peal's own Alchemy providers for PostHog and Resend, over the `@distilled.cloud` SDKs                                               |

Self-hosters need none of it but the App stack, which they deploy to
their own Docker swarm (the docs' self-hosting pages).
[`DEPLOYMENT.md`](DEPLOYMENT.md) describes what runs where: the servers,
releases, backups, alerts and the uptime monitor.
