# Moving production to the App stack

Production runs on its dedicated server (`peal-production`, Scaleway's
Dedibox, `fr-par-1`). Its running release is still the old one: the old
server, released by the Ansible project (`packages/peal-stacks/ansible`,
from `main`) as a Compose stack under `/srv/peal`, behind the
`peal-production` tunnel, whose connector is a systemd unit on the host
reading the server's own routes file. This runbook moves it to the App
stack's `production` stage on the same server, and runs Ansible at no
step: the server, its tunnel, its host names and its buckets stay; what
configures and runs it changes.

| What | Before | After |
| --- | --- | --- |
| The system: accounts, sshd, ufw, updates, swap, journal, Docker, the disks' health | Ansible's `system`, `ssh`, `docker`, `firewall`, `peal_disks` | the Servers stack's `Host` configuration, over SSH (`servers/AGENTS.md`) |
| SSH | the main tunnel, through the host's `cloudflared` unit | SSH's own tunnel, `peal-production-ssh`, whose connector is a container on the host's network that the Environment stack runs |
| Peal | the Compose stack, released by `release.yml` | the App stack, `scripts/production.sh` |
| The main tunnel's connector | the host's `cloudflared` unit, its routes in a file | the App stack's `Tunnel` service, its routes in the Environment stack |
| Backups | `peal-backup` timers on the host, under `/peal` | the App stack's scheduler, under `/app-stack` |
| Secrets | `/srv/peal/secrets.env`, made on the server | Proton Pass, given at each deploy |

This ran on production on 2026-12-01 (`.local/migration/reports/cutover.md`
on the operator's machine), after the sandbox had run the Servers stack's
`Host` configuration and SSH's own tunnel. It stays for a later move of
the same kind (another server, a self-hoster leaving Compose), with what
production taught written in. Every step is the owner's. Read this before
each step, and stop at the first check that fails: the way back is at the
end.

## What moves, and what does not

| What | Moves? | How |
| --- | --- | --- |
| Peal's database (accounts, workspaces, posts, connected accounts) | **No.** Nothing a customer made exists, and the new server's models start from their own events: the old tables have no import. | The owner signs up again on the new server; staff are granted again. The old database stays in its volume on the server and in its backups (`/peal` in the backups bucket) until they expire. |
| Connected social accounts | **No.** | Connected again from the new app. |
| Short links on `peal.link` | **No.** | They answer 404 after the switch. |
| The blog's posts and settings (`peal_blog`, EmDash) | **Yes.** | A dump piped from the old Postgres into the new one, on the server (step 6 of the day). |
| The blog's media | Stays where it is | The blog's bucket is the same; the stack reads it with the Environment stack's key. |
| Media of the old server | Stays where it is | The new server writes under `PEAL_S3_KEY_PREFIX=app-stack-production/`; the old objects are left for the owner to delete once the rollback window is closed. |
| Secrets the old server made (`/srv/peal/secrets.env`) | **No**, but for EmDash's key | Peal's own secrets are made new, once, into Proton Pass ("Production's settings from Proton Pass"). EmDash's key is kept, so the secrets saved in the blog's admin still open: moved once from the server into Proton Pass, then given as `PEAL_BLOG_ENCRYPTION_KEY`. |
| The backups' passphrase | **Kept** | The one already in Proton Pass (`pgBackRest cipher · production`), given as `PEAL_BACKUP_CIPHER_PASS`. The new stanza lives under `/app-stack`, apart from the old `/peal`. |
| Credentials outside services issued (Resend, the platforms' apps, PostHog, Anthropic, Telegram, Slack) | Read from Proton Pass at each deploy | `.env.production` names each by reference; `scripts/production.sh` resolves them with `varlock run` (Varlock's Proton Pass plugin), never into a file or Git. |
| Telemetry history, Grafana's state | **No.** | Lost with the old stack, as retention would. |
| DNS | **Nothing changes** but the SSH name's target | The host names are CNAMEs to the tunnel, which stays; `ssh.peal.social` moves to SSH's own tunnel ("SSH"). |

## Before the day

Days before, in this order. Only step 3 touches the running release: one
restart of Docker.

1. **Credentials for the stacks.** The Alchemy profile `peal` holds
   Cloudflare and Hetzner. Add Scaleway's (`SCW_SECRET_KEY`, the Servers
   stack's guide), which the Servers stack's `production` stage reads, and
   export `PEAL_ADMIN_SSH_PUBLIC_KEYS` (one key per line). The
   configuration makes `ops`'s keys exactly these and revokes any other:
   compare it with the keys that sign in today (`ssh-keygen -lf
   ~ops/.ssh/authorized_keys` on the server, by fingerprint).
2. **The operator's machine** ("SSH", below): `cloudflared` and the
   `~/.ssh/config` entry for `ssh.peal.social`, then `ssh
   ops@ssh.peal.social true` once by hand, which records the host's key
   in `known_hosts` (every later run reads it without asking). Today this
   goes through the main tunnel and the host's unit.
3. **The Servers stack's production stage.** From
   `packages/peal-stacks/servers`: `alchemy plan --stage production
   --profile peal` shows the lookup, `Tags`, one `AdminKey-*` per key and
   `Host` as a creation, which runs nothing on the server. So run its
   checks first, reading only: `bun scripts/check-host.ts production`
   prints each step `ok` or `drift` (the sandbox's first run read 19 of
   40 as drift, all expected). Read every `drift` line against the list
   below. Then `alchemy deploy --stage production --profile peal`. What
   it changes on today's server, from what the Ansible roles left:
   - sshd's file: `MaxSessions 100` and `MaxStartups 100:30:200` for a
     deploy's burst of sessions, and local forwarding to the loopback
     alone (`AllowTcpForwarding local`, `PermitOpen 127.0.0.1:*`, as on
     the sandbox; it was `no`), reloaded, the open sessions kept;
   - sshd's penalties spare the SSH tunnel's address
     (`001-peal-penalties.conf`, `PerSourcePenaltyExemptList
     127.0.0.1/32,::1/128`): every client arrives from the loopback
     through the connector, and OpenSSH 10.2's penalties for connections
     closed before authentication locked them all out on 2026-12-02;
   - `ops` joins the `docker` group: the Environment and App stacks'
     Docker contexts run as `ops`;
   - the files the roles wrote get the baseline's bytes (their headers
     change, their settings do not), Docker's repository its deb822 file,
     `peal-disk-health` the script that also finds the App stack's
     collector;
   - Docker's settings lose `live-restore`, which `docker swarm init`
     refuses: the engine restarts after the deploy has returned (the
     `docker-engine` step, scheduled 15 seconds out; its apt runs first,
     so the restart comes about 30 to 50 seconds after the deploy).
     **The old Compose stack stays down after it**, whatever its
     `restart: unless-stopped`: the old daemon, with `live-restore` on,
     leaves its containers running as it stops; the new one, without it,
     finds them, stops their restart managers and kills them, and does
     not start what it killed that way (production, 2026-12-01: all 11
     containers `Exited`). A daemon that had no `live-restore` (the
     sandbox's) stops and starts them as usual. So be at the server's
     console when it restarts, and start them again at once:

     ```sh
     ssh ops@ssh.peal.social 'sudo peal-compose start'
     ```

     About three minutes without the app on production. The host's
     `cloudflared` unit is no container, and SSH stays up.

   Two minutes later, plan again: `Host` has nothing to do (`noop`). On the
   server, `docker info --format '{{.LiveRestoreEnabled}}'` says `false`,
   `id ops` lists `docker` (in a new SSH connection: a multiplexed one keeps
   the groups it started with), and `sudo peal-compose ps` shows the old
   stack up, healthy.
4. **SSH on its own tunnel** ("SSH", below, "What to do"): the tunnel and
   its connector, standing by, then the name moved.
5. **The settings, from Proton Pass**: the next section, done once.
6. **Room on the server.** Both stacks run side by side from the day's
   step 2 to step 10. Read `free -m` and `df -h /` on the server: the App
   stack's processes take about 3.5 GB (`peal-server/Docker/Memory`)
   beside the old stack's.
7. **The running release.** Note the old server's running commit
   (`readlink /srv/peal/current` on the server) for the way back.
8. **The app's release** (AGENTS.md, "The release"): `gh auth login` on
   the operator's machine with an account that may push to
   `peal-social/peal`, and the commit to deploy pushed to GitHub. Every
   deploy below that serves is a release, so the day's step 8 runs with
   `PEAL_PUBLISH_RELEASE=off`, and the release follows once Peal's own workspace
   has its key and accounts on the new stack (the day's step 11).

## Production's settings from Proton Pass

Every setting production's stage is given lives in the owner's Proton
Pass vault `Peal`, folder Production, as an item `<Thing> · production`
whose fields are named as the settings. `.env.production` (in Git, its
settings declared in `.env.schema`) holds references only
(`protonPass("pass://Peal/<item>/<field>")`); `scripts/production.sh
plan|deploy` runs `varlock run --filter '!#release,!#smoke' -- alchemy …`,
which resolves them into alchemy's environment alone (AGENTS.md, "The
settings' files"), and reads the media bucket's key from the
Environment stack's outputs into its own variables. Nothing is written to a file. A setting given so wins over
what the stack would generate (`StageSecrets.ts`, `BackupSettings`,
`Blog.ts`), so production's own secrets never depend on the stack's
state alone. `varlock run` refuses to start while any reference it
resolves is missing: the steps below make the missing ones. `pass-cli login` first.

1. **Peal's own secrets, made once.** From `packages/peal-stacks/app`:

   ```sh
   bun scripts/keep-secrets.ts production --new
   ```

   It makes the stage's own secrets (`BETTER_AUTH_SECRET`,
   `PEAL_TOKEN_KEYS`, `PEAL_VISITOR_SALT`, `PEAL_INBOX_DIGEST_KEY`, the
   root keys and `BLUESKY_CLIENT_KEYS`) on this machine, straight into the
   item `App stack · production`, and prints their names only. Run again,
   it adds only the fields the item lacks and never replaces one it
   holds. Give them rather than let the stack generate them: on the
   sandbox, a secret the stack generated reached the Api but **not the
   runners**, which got the deploy's public stand-in (`placeholderOf`)
   for `BLUESKY_CLIENT_KEYS` (2026-12-01, `ops-secrets`; the cause,
   stand-ins read as `Config` and bound by Alchemy, is fixed the same
   day, `test/StageBindings.test.ts`). A given one reaches both, and
   stays in Proton Pass.
2. **The backups' passphrase** is the one Peal has kept since the first
   server, `pgBackRest cipher · production`, field
   `PGBACKREST_REPO1_CIPHER_PASS`: nothing to do. The new stanza is
   written under `/app-stack` in the same bucket with the same passphrase.
3. **EmDash's key, moved once from the server into Proton Pass.** It
   exists only in `/srv/peal/secrets.env` on production's server, which
   the old release wrote. The owner runs, from the operator's machine, a
   pipe from the SSH session to `pass-cli`, in which the value is never
   shown nor written to a file:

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
   `Telegram bot · production` in the Proton Pass app, from the old
   vault's item (`Ansible vault · production`, `peal_credentials`): a
   value read by hand in the app, no Ansible run.
5. **Billing**, when the owner turns it on: an item `Stripe · production`
   with `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
   `STRIPE_METER_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION`, and their
   four references in `.env.production` (the schema declares them).
   Without them billing is off.
6. **Check.** `ALCHEMY_STAGE=production bunx varlock load --agent` (from
   `packages/peal-stacks/app`) exits 0 and shows each value redacted. The item `Heartbeat token · production` held the token of
   production's Grafana heartbeat, which ended with Grafana (2026-12-02):
   the item can go.

After the first deploy, `bun scripts/keep-secrets.ts production` updates
the item's fields in place with what the stack generated still (expect
none of the stage's own; the databases' passwords stay in the state).

## SSH

### What the hosting company offers

The Dedibox API (`@distilled.cloud/scaleway`, `dedibox_v1`, read at the
pinned commit) has no firewall and no setting for how SSH reaches a
running server. What it has about SSH:

- **The keys an install authorizes** (`installServer`'s `ssh_key_ids`):
  the project's SSH keys (Scaleway's IAM), which the Servers stack
  registers (`AdminKey-*`). An install wipes the disks.
- **The rescue system** (`startRescue`, `getRescue`): a reboot into a
  system reached by SSH with the hosting company's login and password, on
  the public address, open to the world while it runs.
- **The BMC's console** (`startBMCAccess`, for one IPv4 address, for a
  while), only on a server with a BMC (the lookup's `bmc`).

So whether port 22 is reachable is the host's own choice: ufw and sshd,
which the Servers stack's configuration keeps. ufw refuses every incoming
connection.

### The design: SSH on a tunnel of its own, behind Access

- **A second tunnel**, `peal-production-ssh`, remotely managed by the
  Environment stack (`sshTunnel` in its settings: `SshTunnel` and
  `SshTunnelRoutes`, protected), with one route: `ssh.peal.social` to
  `ssh://127.0.0.1:22`, checked against the `ssh` Access application
  (the owner's policy).
- **Its connector** is cloudflared in a plain Docker container on the
  host's network (`networkMode: host`, so `127.0.0.1:22` is the host's
  sshd), `restart: always`, read-only, with no capability, run from the
  tunnel's token by the Environment stack, which holds the token
  (`environment/src/SshConnector.ts`), over SSH to the engine. Never the
  App stack's: the App stack's deploy runs over this SSH and replaces the
  main tunnel's connector, a swarm service on its own networks, which
  cannot reach the host's loopback. Not a swarm service either: it runs
  before the App stack makes the swarm, and whatever happens to the swarm.
- **No port opens.** ufw keeps refusing every incoming connection.
- **The Servers stack** gives `sshTarget`, `ssh://ops@ssh.peal.social`
  for production (`ssh: { via: "access" }`), which the App stack's
  Docker context dials (`ServerHost` in `alchemy.run.ts`) and the
  Servers stack's configuration signs in with.
- **The way in when the host is broken** (sshd, ufw, Docker or the
  connector): the rescue system from the console, or the BMC's console
  where the server has one. Neither needs Cloudflare.

Rejected: port 22 open to keys only, as the sandbox had until 2026-12-01 (the Dedibox has
no firewall in front, Access would no longer guard SSH, and the
operators' addresses cannot be pinned); the App stack's connector
reaching the host through the swarm's gateway (a deploy's own sessions
would ride the service it rolls); a systemd unit (a container is what
Alchemy's Docker provider declares, replaces and removes like every other
process).

What a container costs: a restart of Docker stops it with everything
else, until Docker starts it again seconds later. So the Servers stack's
change to the engine is detached (the engine restarts after that deploy
has returned), and a new cloudflared release starts the new connector
beside the old one before the old one is removed
(`environment/AGENTS.md`, "SSH's connector"): that removal can cut the
deploy that made it, which then ends on an error, and the next deploy,
through the new connector, changes nothing else.

### The operator's machine

`cloudflared` installed, and in `~/.ssh/config`:

```
Host ssh.peal.social
  User ops
  ProxyCommand cloudflared access ssh --hostname %h
  ControlMaster auto
  ControlPath ~/.ssh/cm-%C
  ControlPersist 10m
```

`ssh ops@ssh.peal.social` opens the browser on Access's sign-in (the
owner's policy) the first time, keeps Access's token for the
application's session (24 hours), then signs in to sshd with the
operator's key. `ControlMaster` carries a deploy's dozens of SSH sessions
as channels of one connection through Access, which sshd's `MaxSessions
100` allows. The Docker CLI and the Servers stack's configuration use
this `ssh`.

### What to do, before the day (its step 4)

1. **Make the tunnel and its connector, standing by.** Production's
   `sshTunnel` is `standby` in the code. From
   `packages/peal-stacks/environment`: `bunx alchemy plan --stage
   production --profile peal` shows four creations, `SshTunnel`,
   `SshTunnelRoutes`, the Docker context `SshConnectorEngine` and the
   container `SshConnector-<digest>`, and nothing else; then deploy it.
   The deploy reaches the engine through `ssh.peal.social`, which still
   points at the main tunnel and the host's unit. Check on the server
   that `docker ps --filter name=peal-production-ssh-connector` shows it
   up, and at Cloudflare that `peal-production-ssh` is healthy with one
   connector.
2. **Move the name.** Set production's `sshTunnel` to `serving` in
   `environment/src/Settings.ts`, plan (one update: the record
   `Hostname-ssh` to the SSH tunnel), deploy. Keep the open session,
   close the multiplexed connection (`ssh -O exit ssh.peal.social`), and
   check `ssh ops@ssh.peal.social true` in a new one.
3. **The plans, the new way.** The Servers and Environment stacks'
   production plans show nothing to do: both now ride SSH's own tunnel.

During the day nothing about SSH changes: step 8 stops the host's
`cloudflared` unit, which no longer carries it.

The way back for SSH alone, before the day's step 7: `sshTunnel` back to
`standby`, deployed, points the name at the main tunnel again, whose
host unit still holds the SSH rule in its file. From step 7 on, the main
tunnel's routes send SSH to 404, and SSH's own tunnel is the one way in
besides the rescue system.

## The day

Every App stack `plan` and `deploy` below runs from
`packages/peal-stacks/app` through `scripts/production.sh`, which gives
the settings from Proton Pass. The commands on the server run as `ops`
through `ssh ops@ssh.peal.social`: they stop what the old release left,
once, and no stack owns them.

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

   It initialises a swarm on the engine, which the old Compose stack and
   SSH's connector ignore, and publishes nothing. `docker service ls`
   shows every service 1/1 and the runners 2/2.

   Run it in a shell with the usual umask (`scripts/production.sh` sets
   `umask 022` itself, and the stack writes its files' modes): a deploy
   run under `umask 077` wrote Grafana's provisioning file 600 into its
   image, and Grafana crash-looped on "permission denied" (2026-12-01).
   The first deploy sends every image the deploying machine builds (the
   blog's and the docs server's are about 600 MB each) over the SSH
   tunnel, one at a time (`peal-server/Docker/EngineLock`): two sent
   together broke there. A load cut midway fails its step; deploy again,
   and the loads already on the server are skipped.
3. **Check it from inside.** `docker exec` into the Api's task:
   `node -e 'fetch("http://127.0.0.1:3000/api/ready").then(r => console.log(r.status))'`
   answers 204 once a runner is up. The scheduler's log (`docker service
   logs` of `PostgresBackups`) shows a full backup, at once.
4. **The restore drill.** From the operator's machine:
   `bun scripts/restore-drill.ts production --context peal-production`.
   It passes before anything else goes on.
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
   `alchemy plan --stage production`, then deploy it. The host's unit,
   started with its own file, keeps serving that file's routes until it
   stops.
8. **Switch.** Stop the old connector, the host's unit the old release
   installed, and keep it from starting at boot:

   ```sh
   sudo systemctl disable --now cloudflared.service
   ```

   then deploy the App stack with its connector, its release left for
   step 11:

   ```sh
   PEAL_PUBLISH_RELEASE=off sh scripts/production.sh deploy
   ```

   The host names answer from the new stack within a minute. Two
   connectors of one tunnel share its traffic: never start this one while
   the old one runs. SSH's own connector is another tunnel's, untouched.
9. **Check from outside.** `https://app.peal.social/api/ready` 204,
   `/login` 200, `https://peal.social`, `/blog/`, `https://docs.peal.social`,
   `https://peal.link/0000000` 404 with `{"code":"not_found"}`. The uptime
   monitor's production group turns green. Run the smoke test from `packages/peal-server`, without a mail
   catcher: `bun scripts/smoke.ts https://app.peal.social`. It signs a
   made-up person up at Resend's address that accepts mail and reaches no
   one, checks the sign-up and that the sign-in waits for the
   confirmation, then, with `PEAL_SMOKE_KEY` in its environment (a key
   with `media:read`, `media:upload` and `media:delete` of a workspace kept
   for it, from Proton Pass), uploads and deletes an image; without the
   key it says it skipped that. The mail's own delivery is the owner's
   sign-up (step 11). Within 15 minutes, the production metrics dataset
   at Axiom shows `peal_host_raid_degraded` from the new collector
   (`servers/runbooks/failed-disk.md`, "Check it reports").
10. **Stop the old stack**, its containers kept with their volumes, and
    its backups' timers:

    ```sh
    sudo peal-compose stop
    sudo systemctl disable --now peal-backup-full.timer peal-backup-diff.timer
    sudo systemctl disable --now peal-backup-copy.timer 2>/dev/null || true
    ```

    The old Grafana stops with it.
11. **The release.** In the new app, Peal's own workspace connects the
    accounts the changelog's posts go to (text alone: X, Bluesky,
    Mastodon, Threads, LinkedIn), asks for no approval, and issues an API
    key with `post:create` and `post:schedule`. Put the key and the
    accounts' ids (separated by commas) in Proton Pass, item `Changelog
    posts · production`, fields `PEAL_CHANGELOG_API_KEY` and
    `PEAL_CHANGELOG_TARGETS` (`.env.production`, tagged `release`). Then, deploying
    nothing:

    ```sh
    sh scripts/production.sh release
    ```

    GitHub gets the release of the commit that runs, and the entries it
    ships go out once. From now on every `sh scripts/production.sh
    deploy` does both.

## The way back

Within the rollback window (a week), while the old containers and
volumes stay:

1. `PEAL_TUNNEL_CONNECTOR=off sh scripts/production.sh deploy`: the new
   connector stops. SSH is not affected: it is on its own tunnel.
2. Production's `tunnelIngress` back to `"local"` with the loopback
   origins in the Environment stack, deployed. The tunnel stays
   remote-managed at Cloudflare; a connector started with a local file
   uses its file's routes.
3. On the server: `sudo systemctl enable --now cloudflared.service`,
   `sudo peal-compose start`, and `sudo systemctl enable --now
   peal-backup-full.timer peal-backup-diff.timer`. Docker starts none of
   the old containers by itself after a restart since `live-restore` went
   (a Servers deploy that changes the engine, a reboot): `sudo
   peal-compose start` again after each, and check `sudo peal-compose
   ps`. If the main tunnel's
   secret was rotated in between, write its token first, through a pipe,
   never shown, from `packages/peal-stacks/environment`:

   ```sh
   bunx alchemy state read Environment/production/output --reveal --profile peal \
     | jq -er '.tunnelToken.__redacted__' \
     | ssh ops@ssh.peal.social 'sudo install -m 0440 -o root -g cloudflared /dev/stdin /etc/cloudflared/token'
   ```

What the new stack recorded in between stays in its volumes, and the
blog's posts written there are not in the old database: copy them back
with the same pipe, the other way, or write them again.

## After the window

Once the owner closes the window, in this order:

1. **The old release's leftovers.** Set production's
   `host.ansibleLeftovers` to `removed` in
   `packages/peal-stacks/servers/src/Settings.ts`, plan (`Host` updates:
   the steps `ansible-cloudflared`, `ansible-backups`, `ansible-stack`),
   deploy. It removes the host's `cloudflared` unit, its package and its
   folders, the old backups' units and scripts, `peal-compose`, the old
   Compose project's containers and `/srv/peal` (EmDash's key moved
   already). Never a volume: the old database's, Grafana's and the
   others (`docker volume ls`, the `peal_*` ones) go by hand once the
   owner says so, and the old media under the bucket's root prefix.
2. **The Ansible project goes.** Nothing on any server needs it from
   step 1: delete `packages/peal-stacks/ansible` and what names it (the
   list is in `.local/migration/reports/cut-ansible.md`, "Deleting the
   Ansible project"), in one pull request.
3. Run the restore drill monthly.

## What the stacks replace

Dead once production has moved, and deleted with the Ansible project:

- **Ansible roles:** `peal_preflight` (the stacks' typed settings),
  `system`, `ssh`, `docker`, `firewall`, `peal_disks` (the Servers
  stack's `Host` configuration, from the baseline the sandbox's first
  boot shares), `cloudflared` (the App stack's `Tunnel` service and the
  Environment stack's SSH connector), `peal_runtime` (the stack's
  settings and secrets, Proton Pass), `peal_release` (the App stack's
  deploy, and its GitHub release and changelog posts by
  `scripts/app-release.ts`), `peal_backup` (the backups' scheduler and the drill), and the
  playbooks `bootstrap.yml`, `site.yml` and `release.yml`.
- **Runbooks:** `restore-database.md` (pgBackRest by hand, then this
  stack's drill), `roll-back.md` (a release by Ansible), `failed-disk.md`
  (now `servers/runbooks/failed-disk.md`).
- **`peal-docker`:** `compose.production.yaml`, `server.Dockerfile` (the
  old server's image; the App stack builds `peal-server`'s runtime
  image), `config/production/grafana/alerting/rules.yaml` (the old
  server's metrics; the stages' alerts are the Telemetry stack's monitors
  at Axiom, the disks' among them).
  This branch keeps no `server.Dockerfile`: `main`'s release builds its
  own until the cutover. `web.Dockerfile`, `static.Dockerfile`,
  `docs.Dockerfile`, `blog.Dockerfile` and `postgres.Dockerfile` stay: the
  stack builds them. The telemetry configuration (`config/`, the contact
  points and the heartbeat among it) stays for `compose.yaml` and
  `compose.production.yaml` alone: the App stack has run no telemetry
  store since 2026-12-02 and reads none of it, but for the folder the
  connector's image is built in (`src/ConfigImage.ts`). `compose.yaml`, the
  development stack, stays while developers use it beside a developer's
  stage.

Dead already, and removed: the `uptime` role, `playbooks/uptime.yml` and
the `uptime` group (the Uptime stack runs the monitor).

## Decisions

Taken (2026-12-01): SSH on a tunnel of its own behind Access, its
connector a container the Environment stack runs; no Ansible at any
step; EmDash's key and the backups' passphrase kept, given from Proton
Pass with every other setting.

- The old media and database: how long the rollback window keeps them.
- sshd on production allows local forwarding to the loopback, as the
  sandbox does (it was off): one file for both servers. Say if
  production should keep it off; the baseline would then take a setting.
