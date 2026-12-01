# Moving production to the App stack

Production runs on its dedicated server (`peal-production`, Scaleway's
Dedibox, `fr-par-1`), configured by the Ansible project
(`packages/peal-stacks/ansible`, `site.yml`) and released by it
(`release.yml`, `compose.production.yaml` from `main`), behind the
`peal-production` tunnel, whose ingress is still the server's own file.
This runbook moves it to the App stack's `production` stage on the same
server: the server, its tunnel, its host names and its buckets stay; what
runs on it changes. Nothing here has been run. Every step is the owner's.

Production has no customers. Read this before each step, and stop at the
first check that fails: the way back is at the end.

## What moves, and what does not

| What | Moves? | How |
| --- | --- | --- |
| Peal's database (accounts, workspaces, posts, connected accounts) | **No.** Nothing a customer made exists, and the new server's models start from their own events: the old tables have no import. | The owner signs up again on the new server; staff are granted again. The old database stays in its volume on the server and in its backups (`/peal` in the backups bucket) until they expire. |
| Connected social accounts | **No.** | Connected again from the new app. |
| Short links on `peal.link` | **No.** | They answer 404 after the switch. |
| The blog's posts and settings (`peal_blog`, EmDash) | **Yes.** | A dump piped from the old Postgres into the new one, on the server (step 6 of the day). |
| The blog's media | Stays where it is | The blog's bucket is the same; the stack reads it with the Environment stack's key. |
| Media of the old server | Stays where it is | The new server writes under `PEAL_S3_KEY_PREFIX=app-stack-production/`; the old objects are left for the owner to delete once the rollback window is closed. |
| Secrets the old server generated (`/srv/peal/secrets.env`) | **No**, but for one choice | The stack makes its own (the guide's "Settings"). EmDash's key is the exception: carry it as `PEAL_BLOG_ENCRYPTION_KEY` to keep the secrets saved in the blog's admin, or re-enter those secrets after the switch ("Decisions"). |
| Credentials outside services issued (Resend, Stripe, the platforms' apps, PostHog, Anthropic, Telegram, Slack) | Re-read from the owner's vault | Exported into the deploy's environment from the vault, as the sandbox's file is, never into Git. |
| Telemetry history, Grafana's state | **No.** | Lost with the old stack, as retention would. |
| DNS | **Nothing changes.** | The host names are CNAMEs to the tunnel, which stays. |

## Before the day

1. **Credentials for the stacks.** The Alchemy profile `peal` holds
   Cloudflare and Hetzner. Add Scaleway's (`SCW_SECRET_KEY`, the
   Servers stack's guide), which the Servers stack's `production` stage
   reads. Without it no plan of production can run.
2. **The Servers stack's `production` stage.** `alchemy plan --stage
   production --profile peal` from `packages/peal-stacks/servers`: the
   lookup, its tags, nothing replaced. Then deploy it: the App stack reads
   its address and architecture (`amd64`, which the backups need).
3. **SSH that a deploy can use.** A deploy opens dozens of SSH sessions
   to the engine at once. The server's `sshd` takes 10 by default: raise
   `MaxSessions` and `MaxStartups` as the sandbox's first boot does
   (`servers/src/Hetzner/first-boot.yaml`), through the Ansible `ssh`
   role, with `site.yml --check --diff` first. Then decide how SSH reaches
   the server once the App stack runs the tunnel's connector: the
   connector runs in a container and cannot reach the host's `sshd` on
   its loopback, so `ssh.peal.social` through the tunnel stops working at
   the switch ("Decisions").
4. **The settings file.** A file of mode 600 outside the repository on the
   operator's machine, like the sandbox's, exported into each command
   below: `PEAL_DOCKER_HOST`, `PEAL_S3_*` (the Environment stack's
   `production` outputs: the media bucket and its new key, with
   `PEAL_S3_KEY_PREFIX=app-stack-production/`), `RESEND_API_KEY`,
   `STRIPE_*`, the platforms' apps, `PEAL_POSTHOG_*`,
   `DOCS_ASSISTANT_MODEL` and `DOCS_ANTHROPIC_API_KEY`, `TELEGRAM_*`,
   `SLACK_ALERTS_WEBHOOK_URL`, and the heartbeat: `PEAL_HEARTBEAT_URL`
   (`https://uptime.peal.social/api/v1/endpoints/production_grafana-heartbeat/external?success=true`)
   with `PEAL_HEARTBEAT_TOKEN` (`alchemy state read Uptime/peal/output
   --reveal`, `productionHeartbeatToken`).
5. **Room on the server.** Both stacks run side by side from step 4 to
   step 9. Read `free -m` and `df -h /` on the server: the App stack's
   processes take about 3.5 GB (`peal-server/Docker/Memory`) beside the
   old stack's.
6. **The running release.** Read the old server's running commit (the
   release notes in the Ansible README) and note it for the way back.

## The day

1. **Plan.** From `packages/peal-stacks/app`, with the settings exported:

   ```sh
   PEAL_TUNNEL_CONNECTOR=off alchemy plan --stage production --profile peal
   ```

   Expect creations only: the swarm, Postgres and its backups, the
   runners, the Api, the crons, the telemetry stack, the site, the docs
   server, the blog and the web app. No Cloudflare resource.
2. **Deploy beside the old stack, dark.**

   ```sh
   PEAL_TUNNEL_CONNECTOR=off alchemy deploy --stage production --profile peal
   ```

   It initialises a swarm on the engine, which the old Compose stack
   ignores, and publishes nothing. `docker service ls` shows every service
   1/1 and the runners 2/2.
3. **Check it from inside.** `docker exec` into the Api's task:
   `node -e 'fetch("http://127.0.0.1:3000/api/ready").then(r => console.log(r.status))'`
   answers 204 once a runner is up. The scheduler's log (`docker service
   logs` of `PostgresBackups`) shows a full backup, at once.
4. **The restore drill.** From the operator's machine:
   `bun scripts/restore-drill.ts production --context <production's
   context>`. It passes before anything else goes on.
5. **Freeze the blog.** Tell editors not to publish for the next hour.
6. **Copy the blog's database**, from one container to the other on the
   server, through a pipe: nothing leaves the server.

   ```sh
   sudo peal-compose exec -T postgres pg_dump --format=custom --username=peal peal_blog \
     | docker exec -i "$(docker ps -q --filter label=com.docker.swarm.service.name=<the stage's Postgres service>)" \
         pg_restore --username=peal --dbname=peal_blog --no-owner --role=peal_blog --clean --if-exists
   ```

   Then restart the blog's service (`docker service update --force`) and
   open an article through `docker exec` as in step 3, on port 4324.
7. **Move the tunnel's routes into code.** In
   `packages/peal-stacks/environment/src/Settings.ts`, production gets
   `tunnelIngress: "remote"` and the `edge` origins, as the sandbox did.
   `alchemy plan --stage production`, then deploy it. The old connector,
   started with its own file, keeps serving its own routes until it stops.
8. **Switch.** Stop the old connector (`sudo systemctl stop cloudflared`
   and `disable`, the Ansible role's unit), then deploy the App stack with
   the connector:

   ```sh
   alchemy deploy --stage production --profile peal
   ```

   The host names answer from the new stack within a minute. Two
   connectors of one tunnel share its traffic: never start this one while
   the old one runs.
9. **Check from outside.** `https://app.peal.social/api/ready` 204,
   `/login` 200, `https://peal.social`, `/blog/`, `https://docs.peal.social`,
   `https://peal.link/0000000` 404 with `{"code":"not_found"}`. The uptime
   monitor's production group turns green, and its Grafana heartbeat
   with it. Run the smoke test against `https://app.peal.social` with an
   address of the owner's, and confirm the mail arrives.
10. **Stop the old stack.** `sudo peal-compose down` (the volumes stay),
    and stop its timers: `sudo systemctl disable --now
    peal-backup-full.timer peal-backup-diff.timer` (and
    `peal-backup-copy.timer` where it exists). The old Grafana stops with
    it.

## The way back

Within the rollback window (a week), while the old volumes stay:

1. `PEAL_TUNNEL_CONNECTOR=off alchemy deploy --stage production`: the new
   connector stops.
2. Production's `tunnelIngress` back to `"local"` with the loopback
   origins in the Environment stack, deployed. The tunnel stays
   remote-managed at Cloudflare; a connector started with a local file
   uses its file's routes.
3. `sudo systemctl enable --now cloudflared`, `sudo peal-compose up -d`,
   and the backup timers enabled again. If the tunnel's secret was
   rotated in between, write its token again with `site.yml --limit
   production` (the `cloudflared` role) first.

What the new stack recorded in between stays in its volumes, and the
blog's posts written there are not in the old database: copy them back
with the same pipe, the other way, or write them again.

## After the window

- `alchemy destroy` is never needed for the old stack: remove its
  volumes by hand once the owner says so (`docker volume ls`, the
  `peal_*` volumes of Compose), and the old media under the bucket's
  root prefix.
- Retire what the App stack replaced (below), in one pull request.
- Run the restore drill monthly.

## What the App stack replaces

Dead once production has moved:

- **Ansible roles:** `peal_runtime` (the stack's settings and secrets,
  the `peal-compose` wrapper), `peal_release` (the release, built on the
  operator's machine), `peal_backup` (the scheduler and the drill),
  `cloudflared` (the connector service), `peal_preflight`, and the
  playbooks `release.yml` and `site.yml`'s runtime half. `system`, `ssh`,
  `docker`, `firewall` and `peal_disks` keep a reason to live while
  production's server is configured by hand-run Ansible (Alchemy has no
  resource inside a running host): what stays is a small baseline
  project, or the server rebuilt from a first-boot script.
- **Runbooks:** `restore-database.md` (pgBackRest by hand, then this
  stack's drill), `roll-back.md` (a release by Ansible).
- **`peal-docker`:** `compose.production.yaml`, `server.Dockerfile` (the
  old server's image; the App stack builds `peal-server`'s runtime
  image), `config/production/grafana/alerting/rules.yaml` (the old
  server's metrics; the stack's rules are
  `peal-server/grafana/alerting/rules.yaml`). This branch keeps no
  `server.Dockerfile`: the release builds `main`'s until the cutover.
  `compose.self-host.yaml`, `self-host/` and `self-host.env.example` are
  gone already: self-hosters deploy the App stack
  (`PEAL_STAGE_KIND=self-host`). `web.Dockerfile`, `static.Dockerfile`,
  `docs.Dockerfile`, `blog.Dockerfile`, `postgres.Dockerfile`, the
  telemetry configuration, the contact points and the heartbeat stay: the
  stack builds and reads them. `compose.yaml`, the development stack,
  stays while developers use it beside a developer's stage.

Dead already, and removed: the `uptime` role, `playbooks/uptime.yml` and
the `uptime` group (the Uptime stack runs the monitor). The `sandbox`
group stays as the tests' second environment until the roles go.

## Decisions

- How SSH reaches production after the switch: port 22 open at the
  hosting company's firewall, keys only, as the sandbox (its guide), or
  a second tunnel for SSH alone, run by the host's own connector.
- EmDash's key: carry the old one as `PEAL_BLOG_ENCRYPTION_KEY` through
  the planned move's pipe (the stacks' guide), or let the stack make a
  new one and re-enter what the blog's admin saved.
- The old media and database: how long the rollback window keeps them.
