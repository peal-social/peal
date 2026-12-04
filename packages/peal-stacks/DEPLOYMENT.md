# Deployment

How Peal's own servers run: production and the sandbox behind Cloudflare,
their releases, backups and alerts, and the uptime monitor that watches
them from outside. Self-hosters need none of it: they deploy the App
stack to their own Docker swarm (the docs' self-hosting pages). Every
piece is an Alchemy stack in this folder, each with its guide; nothing
changes a server but a stack's deploy, after its plan.

## Servers

| Server     | What it runs                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Production | The App stack's `production` stage: Postgres, the Api and the cluster's runners, the web app, the site, the docs, the blog, the collector  |
| Sandbox    | The App stack's `sandbox` stage, before production, with its own database, buckets, Stripe account and platform apps, and the Uptime stack |

Production is a dedicated server, the sandbox a cloud server, both in
Europe, on Ubuntu LTS, with security updates every day, an admin account
that signs in with a key, and a firewall that refuses every connection it
does not need. The Servers stack configures both
([`servers/AGENTS.md`](servers/AGENTS.md)). Each is reached only through
Cloudflare Tunnels it dials out to, SSH included, and Cloudflare Access
guards SSH, the admin and the whole sandbox (the Environment stack).

Secrets a stack makes stay in its encrypted state, with a copy in the
owner's Proton Pass vault where losing the state would lose data;
credentials outside services issue come from Proton Pass through Varlock,
from each stack's `.env.<stage>` of references ([`AGENTS.md`](AGENTS.md)).

## Releases

A production deploy is the release: `app/scripts/production.sh` builds the
images of one commit on the operator's machine, sends them to the server
over SSH, deploys, then publishes the GitHub release and the changelog's
posts ([`app/AGENTS.md`](app/AGENTS.md), "The release"). The server
applies its migrations before it listens. The sandbox gets a commit
first. To roll one back, deploy the commit before it: migrations do not
run backwards, so each one keeps the commit before it working.

## Backups

Postgres archives its write-ahead log to Cloudflare R2 with pgBackRest at
least every 5 minutes, and takes a full backup weekly and a differential
one daily. The database can be restored to any moment of the last three
weeks ([`app/runbooks/restore-database.md`](app/runbooks/restore-database.md)),
and a drill restores the latest backup monthly without touching the
stage. Backups are encrypted before they leave the server. Media live in
R2 and are not copied again.

## Alerts

Production and the sandbox send their traces, logs and metrics to Axiom,
in the European Union, each to datasets of its own (the Telemetry stack).
Monitors there send each environment's alerts to a Telegram chat and a
Slack channel of its own: when the server fails requests or logs errors,
when publishing is late or keeps failing, when a scheduled job stops,
when no backup has finished for 25 hours or the last one failed, when the
disk or the memory is almost full, when a RAID array is degraded, when a
disk reports that it is failing, and when an environment sends nothing
for 15 minutes.

## Uptime

The Uptime stack's monitor watches production and the sandbox as people
reach them, through Cloudflare, so its alerts still go out when
Cloudflare, a tunnel or a server is down:

| Check                 | Passes when                                                                |
| --------------------- | -------------------------------------------------------------------------- |
| The site and the docs | `/` answers `200` within a second, every minute                            |
| The web app           | `/login` answers `200` within two seconds, every minute                    |
| The API               | `/api/ready` answers `204` within a second, every minute                   |
| Each host name        | Its certificate is valid for two more weeks, and it resolves through Quad9 |

A redirect fails a check. The sandbox, behind Cloudflare Access, is
checked with a service token that Access lets in. An external Cloudflare
Worker canary (`CanaryWorker.ts` in `peal-stacks/uptime`) probes
production and the Gatus status page every 5 minutes as a dead-man's
switch so a sandbox outage cannot silence alerts.

The same dashboard is Peal's public status page, at
[status.peal.social](https://status.peal.social): read-only, it shows
every check and when it failed. Its name points at the monitor's server
without going through Cloudflare, so it answers when Cloudflare does not.
