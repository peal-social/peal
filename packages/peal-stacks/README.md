# Peal Stacks

How Peal's infrastructure and servers run: production and the sandbox behind Cloudflare, their releases, backups, alerts, and uptime monitoring. Every piece is an Alchemy stack in this folder; nothing changes a server except a stack's deploy after its plan.

## Stack Map

| Group | Path | Package | Alchemy Stack | Stages | State Backend | Owns |
| --- | --- | --- | --- | --- | --- | --- |
| `global/` | `global/account` | `peal-stacks-account` | `Account` | `peal` | `Cloudflare.state()` | `peal.social` & `peal.link` zones, DNS, rulesets, Access policies |
| `global/` | `global/github` | `peal-stacks-github` | `GitHub` | `peal` | `Cloudflare.state()` | GitHub org/repo settings and secrets |
| `global/` | `global/workspace` | `peal-stacks-workspace` | `Workspace` | `peal` | `Cloudflare.state()` | Google Workspace configuration |
| `global/` | `global/uptime` | `peal-stacks-uptime` | `Uptime` | `peal` | `Cloudflare.state()` | Gatus + Caddy status page (`status.peal.social`) + Cloudflare canary Worker |
| `stages/` | `stages/servers` | `peal-stacks-servers` | `Servers` | `sandbox`, `production` | `Cloudflare.state()` | Scaleway Dedibox, Hetzner sandbox VM, SSH baseline & firewall |
| `stages/` | `stages/environment` | `peal-stacks-environment` | `Environment` | `sandbox`, `production` | `Cloudflare.state()` | Cloudflare Tunnels, Access apps, EU R2 buckets, Turnstile |
| `stages/` | `stages/telemetry` | `peal-stacks-telemetry` | `Telemetry` | `sandbox`, `production` | `Cloudflare.state()` | Axiom datasets, monitors, and dashboards |
| `stages/` | `stages/sites` | `peal-stacks-sites` | `Sites` | `sandbox`, `production` | `Cloudflare.state()` | Cloudflare Workers (`peal-site`, `peal-docs`, `peal-blog` on D1/R2/KV, `/pulse/site/e/` relay, `CliHost`) & Zone Workers Routes |
| `stages/` | `stages/app` | `peal-stacks-app` | `App` | `sandbox`, `production`, local | `Cloudflare.state()` / `.alchemy/` | Docker Swarm app stack (Postgres, API, runners, web, collector) |
| `tooling/` | `tooling/dev` | `peal-stacks-dev` | `Dev` | local | `.alchemy/` | Local contributor services (Postgres, SeaweedFS, Mailpit, stripe-mock) |
| `tooling/` | `tooling/app-images` | `peal-stacks-app-images` | `AppImages` | CI / local | `.alchemy/` | Prebuilt GHCR `peal-{api,runner,web}` images |
| `tooling/` | `tooling/cli-image` | `peal-stacks-cli-image` | `CliImage` | CI / local | `.alchemy/` | Prebuilt GHCR `peal-cli` image |
| `tooling/` | `tooling/compose` | — | — | self-host | — | Docker Compose (`docker-compose.yml` + `.env.example`) for self-hosting |
| `lib/` | `lib/providers` | `peal-stacks-providers` | — | library | — | Shared custom Alchemy providers (PostHog, Resend, GoogleWorkspace) |
| `lib/` | `lib/topology` | `peal-stacks-topology` | — | library | — | Shared domains, environment hostnames/URLs, uptime hosts, admin user, repo root discovery |

Deploy order for a new environment: `global/account` → `stages/servers` → `stages/environment` → `stages/telemetry` → `stages/sites` → `stages/app` → `global/uptime`.

Plan or deploy any single stack with the shared wrapper:

```sh
sh packages/peal-stacks/scripts/stack.sh stages/servers production plan
```

## Servers

| Server | What it runs |
| --- | --- |
| Production | The App stack's `production` stage (`stages/app`): Postgres, the Api, the cluster's runners, the web app, and the collector (site, docs, and blog run on Cloudflare Workers via `stages/sites`) |
| Sandbox | The App stack's `sandbox` stage, before production, with its own database, buckets, Stripe account and platform apps, and the Uptime stack |

Production is a dedicated server, the sandbox a cloud server, both in Europe, on Ubuntu LTS, with security updates every day, an admin account that signs in with a key, and a firewall that refuses every connection it does not need. The Servers stack (`stages/servers`) configures both. Each is reached only through Cloudflare Tunnels it dials out to, SSH included, and Cloudflare Access guards SSH, the admin and the whole sandbox (`stages/environment`).

Secrets a stack makes stay in its encrypted state, with a copy in the owner's Proton Pass vault where losing the state would lose data; credentials outside services issue come from Proton Pass: each stack lists Alchemy's Proton Pass provider in its `secrets` and names its references in its `src/Secrets.ts` (the Account stack reads its item whole).

## Releases

A production deploy is the release: `stages/app/scripts/production.sh` builds the images of one commit on the operator's machine, sends them to the server over SSH, deploys, then publishes the GitHub release and the changelog's posts. The server applies its migrations before it listens. The sandbox gets a commit first. To roll one back, deploy the commit before it: migrations do not run backwards, so each one keeps the commit before it working.

## Backups

Postgres archives its write-ahead log to Cloudflare R2 with pgBackRest at least every 5 minutes, and takes a full backup weekly and a differential one daily. The database can be restored to any moment of the last three weeks ([`stages/app/runbooks/restore-database.md`](stages/app/runbooks/restore-database.md)), and a drill restores the latest backup monthly without touching the stage. Backups are encrypted before they leave the server. Media live in R2 and are not copied again.

## Alerts

Production and the sandbox send their traces, logs and metrics to Axiom, in the European Union, each to datasets of its own (`stages/telemetry`). Monitors there send each environment's alerts to a Telegram chat and a Slack channel of its own: when the server fails requests or logs errors, when publishing is late or keeps failing, when a scheduled job stops, when no backup has finished for 25 hours or the last one failed, when the disk or the memory is almost full, when a RAID array is degraded, when a disk reports that it is failing, and when an environment sends nothing for 15 minutes.

## Uptime

The Uptime stack's monitor (`global/uptime`) watches production and the sandbox as people reach them, through Cloudflare, so its alerts still go out when Cloudflare, a tunnel or a server is down:

| Check | Passes when |
| --- | --- |
| The site and the docs | `/` answers `200` within a second, every minute |
| The web app | `/login` answers `200` within two seconds, every minute |
| The API | `/api/ready` answers `204` within a second, every minute |
| Each host name | Its certificate is valid for two more weeks, and it resolves through Quad9 |

A redirect fails a check. The sandbox, behind Cloudflare Access, is checked with a service token that Access lets in. An external Cloudflare Worker canary ([`CanaryWorker.ts`](global/uptime/src/CanaryWorker.ts)) probes production and the Gatus status page every 5 minutes as a dead-man's switch so a sandbox outage cannot silence alerts.

The same dashboard is Peal's public status page, at [status.peal.social](https://status.peal.social): read-only, it shows every check and when it failed. Its name points at the monitor's server without going through Cloudflare, so it answers when Cloudflare does not.
