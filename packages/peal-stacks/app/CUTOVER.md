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
| Secrets the old server generated (`/srv/peal/secrets.env`) | **No**, but for EmDash's key | Peal's own secrets are made new, once, into Proton Pass ("Production's settings from Proton Pass"). EmDash's key is kept, so the secrets saved in the blog's admin still open: moved once from the server into Proton Pass, then given as `PEAL_BLOG_ENCRYPTION_KEY`. |
| The backups' passphrase | **Kept** | The one already in Proton Pass (`pgBackRest cipher · production`), given as `PEAL_BACKUP_CIPHER_PASS`. The new stanza lives under `/app-stack`, apart from the old `/peal`. |
| Credentials outside services issued (Resend, the platforms' apps, PostHog, Anthropic, Telegram, Slack) | Read from Proton Pass at each deploy | `production.pass.env` names each by reference; `scripts/production.sh` resolves them with `pass-cli run`, never into a file or Git. |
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
   role, with `site.yml --check --diff` first. Then move SSH to a tunnel
   of its own, days before the switch ("SSH after the switch").
4. **The settings, from Proton Pass.** No settings file: the next
   section, done once.
5. **Room on the server.** Both stacks run side by side from step 4 to
   step 9. Read `free -m` and `df -h /` on the server: the App stack's
   processes take about 3.5 GB (`peal-server/Docker/Memory`) beside the
   old stack's.
6. **The running release.** Read the old server's running commit (the
   release notes in the Ansible README) and note it for the way back.

## Production's settings from Proton Pass

Every setting production's stage is given lives in the owner's Proton
Pass vault `Peal`, folder Production, as an item `<Thing> · production`
whose fields are named as the settings. `production.pass.env` (in Git)
holds references only (`pass://Peal/<item>/<field>`);
`scripts/production.sh plan|deploy` runs `pass-cli run --env-file
production.pass.env -- alchemy …`, which resolves them into alchemy's
environment alone, and reads the media bucket's key and the heartbeat's
token from the Environment and Uptime stacks' outputs into its own
variables. Nothing is written to a file. A setting given so wins over
what the stack would generate (`StageSecrets.ts`, `BackupSettings`,
`Blog.ts`), so production's own secrets never depend on the stack's
state alone. `pass-cli run` refuses to start while any reference is
missing: the steps below make the missing ones. `pass-cli login` first.

1. **Peal's own secrets, made once.** From `packages/peal-stacks/app`:

   ```sh
   bun scripts/keep-secrets.ts production --new
   ```

   It makes the eight (`BETTER_AUTH_SECRET`, `PEAL_TOKEN_KEYS`,
   `PEAL_VISITOR_SALT`, `PEAL_INBOX_DIGEST_KEY`, the three root keys and
   `BLUESKY_CLIENT_KEYS`) on this machine, straight into the item `App
   stack · production`, and prints their names only. Give them rather
   than let the stack generate them: on the sandbox, a secret the stack
   generated reached the Api but **not the runners**, which got the
   deploy's public stand-in (`placeholderOf`) for `BLUESKY_CLIENT_KEYS`
   (2026-12-01, `ops-secrets`; the cause, stand-ins read as `Config` and
   bound by Alchemy, is fixed the same day, `test/StageBindings.test.ts`).
   A given one reaches both, and stays in Proton Pass.
2. **The backups' passphrase** is the one Peal has kept since the first
   server, `pgBackRest cipher · production`, field
   `PGBACKREST_REPO1_CIPHER_PASS`: nothing to do. The new stanza is
   written under `/app-stack` in the same bucket with the same passphrase.
3. **EmDash's key, moved once from the server into Proton Pass.** It
   exists only in `/srv/peal/secrets.env` on production's server, which
   the Ansible role `peal_runtime` wrote. The owner runs, from the
   operator's machine, a pipe from the SSH session to `pass-cli`, in
   which the value is never shown nor written to a file:

   ```sh
   folder=$(pass-cli folder list --vault-name Peal | sed -n 's/^- Production: //p')
   ssh ops@ssh.peal.social "sudo sed -n 's/^PEAL_BLOG_ENCRYPTION_KEY=//p' /srv/peal/secrets.env" \
     | jq -Rc '{title: "Blog · production", note: "EmDash key, moved from /srv/peal/secrets.env", sections: [{section_name: "Settings", fields: [{field_name: "PEAL_BLOG_ENCRYPTION_KEY", field_type: "hidden", value: .}]}], extra_fields: []}' \
     | pass-cli item create custom --vault-name Peal --folder-id "$folder" --from-template -
   ```

   Check the copy by digest, then nothing else is carried
   (`packages/peal-stacks/AGENTS.md`):

   ```sh
   ssh ops@ssh.peal.social "sudo sed -n 's/^PEAL_BLOG_ENCRYPTION_KEY=//p' /srv/peal/secrets.env" | tr -d '\n' | shasum -a 256
   pass-cli item view --vault-name Peal --item-title "Blog · production" --field PEAL_BLOG_ENCRYPTION_KEY | tr -d '\n' | shasum -a 256
   ```

   Both lines show the same digest. The old server keeps its file until
   the rollback window closes.
4. **The alerts' channel.** Add the field `TELEGRAM_CHAT_ID` (hidden) to
   `Telegram bot · production` in the Proton Pass app, from the Ansible
   vault (`Ansible vault · production`, `peal_credentials`).
5. **Billing**, when the owner turns it on: an item `Stripe · production`
   with `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
   `STRIPE_METER_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION`, and their
   four references in `production.pass.env`. Without them billing is off.
6. **Check.** `pass-cli run --env-file production.pass.env -- true`
   exits 0. The item `Heartbeat token · production` holds the token from
   before the Uptime stack made its own; the script reads the Uptime
   stack's instead, and the item can go.

After the first deploy, `bun scripts/keep-secrets.ts production` lists
what the stack generated still (expect none of the eight; Grafana's and
the databases' passwords stay in the state).

## SSH after the switch

Today `ssh.peal.social` reaches sshd through Access and the production
tunnel, whose connector is the host's `cloudflared` (the Ansible role
`cloudflared`, on the host's network, so `ssh://127.0.0.1:22` is the
host's sshd). After the switch the tunnel's connector is the App stack's
`Tunnel` service, a container on the stack's edge networks: its
`127.0.0.1` is its own, and its routes send the SSH name to
`http_status:404` (the Environment stack's `edge` origins).

**The design: SSH on a tunnel of its own, run by the host.** A second
tunnel, `peal-production-ssh`, carries the SSH name alone, remotely
managed by the Environment stack with one route, `ssh.peal.social` to
`ssh://127.0.0.1:22` behind the same Access application (its `ssh`
audience). Its connector is a second systemd unit on the host,
`cloudflared-ssh`, run from that tunnel's token alone. No port opens,
Access still guards the name, and the App stack's deploy, which runs
over SSH, never travels through a connector that the deploy itself
replaces or can break.

The other two ways, and why not:

- *The stack's connector reaching the host through the swarm's gateway*
  (`ssh://172.18.0.1:22`, `docker_gwbridge`): the deploy's own SSH
  sessions would ride the `Tunnel` service that the deploy rolls
  (`start-first`, yet the old task's sessions end with it), and a deploy
  that breaks the connector, the swarm or Docker leaves no way in but
  the hosting company's console. It also needs sshd and the firewall to
  accept the gateway's subnet.
- *The sandbox's way, port 22 open with keys only* (the Servers stack's
  Hetzner firewall): it opens a port, which the owner wants to avoid in
  production, and a Dedibox has no firewall resource in the Servers stack.

Not tried on the sandbox: its shape differs (port 22 open at Hetzner, no
connector on the host, `sandbox-ssh` answers 404), so a test there would
first have to build this design on it.

What to build, before the day (code, then the owner applies it):

1. **Environment stack.** A setting `sshTunnel: boolean` per environment
   (production `true`, sandbox `false`). Where true, `src/Tunnel.ts`
   declares `Cloudflare.Tunnel.Tunnel("SshTunnel", { name:
   "peal-production-ssh", configSrc: "cloudflare" })` (protected), its
   `Cloudflare.Tunnel.Configuration("SshTunnelRoutes")` with the SSH rule
   alone (`ssh://127.0.0.1:22`, `originRequest.access` on the `ssh`
   audience) and the catch-all 404, points the record `Hostname-ssh` at
   `<ssh tunnel id>.cfargotunnel.com` instead of the main tunnel, leaves
   the SSH rule out of the main tunnel's routes, and outputs
   `sshTunnelToken`. Tests: the recorded production resources.
2. **Ansible, role `cloudflared`.** A second unit, `cloudflared-ssh`:
   `cloudflared --no-autoupdate tunnel --metrics 127.0.0.1:20242 run
   --token-file /etc/cloudflared/ssh-token`, no `--config`, the same
   hardening as `cloudflared.service`; the token from the vault
   (`cloudflared_ssh_tunnel_token`) or written on the server, checked by
   name only. `site.yml --check --diff`, then applied.
3. **The token onto the server**, piped, never shown, from
   `packages/peal-stacks/environment`:

   ```sh
   alchemy state read Environment/production/output --reveal --profile peal --backend cloudflare \
     | jq -er '.sshTunnelToken.__redacted__' \
     | ssh ops@ssh.peal.social 'sudo install -m 0440 -o root -g cloudflared /dev/stdin /etc/cloudflared/ssh-token'
   ```

   Then `site.yml --limit production` starts `cloudflared-ssh`; Cloudflare
   shows the SSH tunnel healthy with one connector.
4. **Move the name.** Deploy the Environment stack's production stage:
   the record `ssh.peal.social` now points at the SSH tunnel. Check
   `ssh ops@ssh.peal.social true` through Access in a new session, and
   keep the open session until it passes. Both tunnels run on the host
   until the switch; step 8 of the day stops `cloudflared`, never
   `cloudflared-ssh`.

The way back for SSH alone: point `Hostname-ssh` at the main tunnel
again (the old connector still holds the SSH rule in its file) and
deploy the Environment stack.

## The day

Every `plan` and `deploy` below runs from `packages/peal-stacks/app`
through `scripts/production.sh`, which gives the settings from Proton
Pass.

1. **Plan.**

   ```sh
   PEAL_TUNNEL_CONNECTOR=off sh scripts/production.sh plan
   ```

   Expect creations only: the swarm, Postgres and its backups, the
   runners, the Api, the crons, the telemetry stack, the site, the docs
   server, the blog and the web app. No Cloudflare resource, and no
   `Random` of Peal's own secrets, of `BackupCipherPass` or of
   `BlogEncryptionKey`: all are given.
2. **Deploy beside the old stack, dark.**

   ```sh
   PEAL_TUNNEL_CONNECTOR=off sh scripts/production.sh deploy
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
   and `disable`, the Ansible role's unit; `cloudflared-ssh`, the SSH
   tunnel's, keeps running), then deploy the App stack with the
   connector:

   ```sh
   sh scripts/production.sh deploy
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

1. `PEAL_TUNNEL_CONNECTOR=off sh scripts/production.sh deploy`: the new
   connector stops. SSH is not affected: it is on its own tunnel.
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
  the `cloudflared` unit (the main tunnel's connector, and its routes
  file), `peal_preflight`, and the playbooks `release.yml` and
  `site.yml`'s runtime half. `system`, `ssh`, `docker`, `firewall`,
  `peal_disks` and the `cloudflared` role's `cloudflared-ssh` unit keep a reason to live while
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

Taken (2026-12-01): SSH on a tunnel of its own, run by the host ("SSH
after the switch"); EmDash's key and the backups' passphrase kept, given
from Proton Pass with every other setting ("Production's settings from
Proton Pass").

- The old media and database: how long the rollback window keeps them.
