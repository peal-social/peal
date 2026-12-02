# The Servers stack

`peal-stacks-servers`: Peal's two servers, one stage each, which differ by
their settings alone (`src/Settings.ts`):

| Stage | Hosting | What the stack does |
| --- | --- | --- |
| `sandbox` | a Hetzner Cloud server (`cx23`, Nuremberg), with `@alchemy.run/hetzner` | declares it whole: the server, its first boot, the administrators' SSH key and its firewall, and configures its running system over SSH, as production's |
| `production` | a dedicated server at Scaleway's Dedibox offer | looks it up by host name, sets its tags and reverse DNS, registers the administrators' keys an install takes, and configures its system over SSH |

Its typed handle (`src/Stack.ts`) gives the App and Uptime stacks the
server's address, kept `Redacted`, and its architecture, which the App
stack checks before it deploys: PostgreSQL restores a backup only on the
architecture it was taken on. Both stages answer the same outputs.

## The sandbox: a Hetzner Cloud server

`src/Hetzner/Sandbox.ts` declares:

- `AdminKey`: the first administrator's public key, registered with the
  project (`peal-sandbox-admin`);
- `Firewall` (`peal-sandbox`) in front of the server's public addresses:
  HTTPS (443, the uptime monitor's Caddy) and ping, nothing else. SSH
  comes only through its own tunnel (below); port 22 closed on
  2026-12-01. It replaces ufw: a cloud firewall filters before the
  server, and a port Docker publishes cannot pass it;
- `Server` (`peal-sandbox`): `cx23`, `ubuntu-24.04`, `nbg1`, with
  `deleteProtection` on, Alchemy's own bootstrap off (no Node, no deploy key
  of Alchemy's), and the first boot it was built with (below).

The server was not made by this stack: it existed in the project, and was
wiped on 2026-11-30 by Hetzner's in-place rebuild (same id, same two
addresses, its paid backup option kept) with this first-boot script, then
adopted (`--adopt`). The stack adds no paid resource: no volume, snapshot,
extra address or load balancer, and it never turns the backup option on or
off (the provider has no such prop; it stays as the console set it).

### The first boot

`first-boot.yaml` (cloud-init) does what the Ansible roles `system`, `ssh`,
`docker` and `firewall` did, as far as a first boot can. Its files and
Docker's pinned packages are not written in it: `src/Hetzner/FirstBoot.ts`
fills them from `src/Host/Baseline.ts`, the baseline production's
configuration applies too, so the two servers cannot drift
(`test/Host.test.ts`). A dated revision holds them written out, as built.

- the `ops` account, with the administrators' keys
  (`PEAL_ADMIN_SSH_PUBLIC_KEYS`, one per line, read at deploy from the
  operator's environment, as the inventory kept them out of Git), no
  password, sudo without one, in the `docker` group;
- root's logins and password sign-in off, sshd's settings of the `ssh`
  role, but for port forwarding: `local`, to the server's loopback alone
  (`PermitOpen 127.0.0.1:*`), for the operators' door and the monitor's
  dashboard;
- UTC, chrony, the security updates every day, the reboot an update asks
  for at 03:30 (`peal-reboot`, which holds it while an md array is
  degraded; a cloud server has none), a 2 GiB swap file, the journal at
  500 MB;
- Docker Engine and its plugins from Docker's repository, its key checked
  by its SHA-256, pinned at the `docker` role's versions for noble; the
  engine's logs local and rotated (10 MB, 3 files). `live-restore` is left
  out: Docker refuses it in swarm mode, which the App stack runs.

### What a first boot cannot keep up

cloud-init runs once. A new administrator's key, a removed one, a changed
package policy, a Docker bump, an sshd change: none reaches a running
server by deploying this stack. The answer is to rebuild the server from
the script, not to change the server by hand.

Alchemy's Hetzner provider replaces a server whose `userData` differs from
the one its state holds, and has no way to keep a property out of its
diff. So a running server keeps sending, byte for byte, the script it was
built with: `first-boot.yaml` is the next build's script, a dated
`first-boot.<date>.yaml` is the one a running server was built or adopted
with, and the server's settings name its revision (`firstBoot`, the
revisions in `src/Hetzner/FirstBoot.ts`). The sandbox's is `2026-11-30`. A
change to `first-boot.yaml` plans no change to a running server; a dated
file is never edited (its hash is pinned in the tests).

A rebuild:

1. change `first-boot.yaml` or `PEAL_ADMIN_SSH_PUBLIC_KEYS` (a changed
   key also changes the built script: that is a rebuild too), and set the
   stage's `firstBoot` to `next`;
2. `alchemy plan --stage sandbox` shows `Server` replaced (delete, then
   create under the same name);
3. a replacement deletes the server's disk, its backups and its two
   addresses, and gives it new ones: the uptime names' records
   (`PEAL_UPTIME_IPV4`, `PEAL_UPTIME_IPV6`, the Account stack) must follow,
   and the App and Uptime stacks be deployed again. `deleteProtection`
   refuses it until a person sets it to `false` and deploys;
4. once built, copy `first-boot.yaml` to `first-boot.<date>.yaml`, add
   that revision, point the stage at it, and delete the revision no stage
   names any more.

sshd's `MaxSessions 100` and `MaxStartups 100:30:200`, which a deploy's
burst of SSH sessions needs, came after the sandbox's build: they are in
`first-boot.yaml`, and were copied by hand onto the running server
(`/etc/ssh/sshd_config.d/000-peal.conf`, checked with `sshd -t`, then a
reload) on 2026-11-30. The next rebuild takes them from the script.
`first-boot.2026-11-30.yaml` is `first-boot.yaml` without them, which is
what the adopted state should hold: if `plan --stage sandbox` still shows
`Server` replaced, the state holds other bytes (read them with
`alchemy state read`, put them in the dated file, and fix its hash in the
test); never deploy that plan.

Hetzner's own rebuild (`POST /servers/{id}/actions/rebuild` with
`user_data`) keeps the id, the addresses and the backups; it is what wiped
the server the first time. The stack has no resource for it: done that
way, deploy the stack afterwards with the same script, which then plans
no change.

### Its running system, and SSH: as production's

Since 2026-12-01 the sandbox is reached and configured the way production
will be, so that production's way is proved on a real server first:

- `Host`, the configuration production gets (below, "The system's
  configuration"), keeps what the first boot wrote on the running server,
  with the sandbox's own `host` settings: its swap file, no image account,
  `firewall: "hosting"` (Hetzner's firewall filters in front; ufw is left
  alone), and `ansibleLeftovers: "removed"` (Ansible never ran there, so
  its checks pass as they are). A key, sshd or Docker change now reaches
  the running server by a deploy, without a rebuild.
- SSH rides the Environment stack's SSH tunnel behind Access's `ssh`
  application, at `sandbox-ssh.peal.social` (`ssh: { via: "access" }`):
  `sshTarget`, which the App stack's Docker context and `Host` sign in
  with, is `ssh://ops@sandbox-ssh.peal.social`. The operator's SSH
  configuration gives that name `ProxyCommand cloudflared access ssh
  --hostname %h` and `ControlMaster`, and checks the host key under the
  address's entry (`HostKeyAlias`).
- Port 22 is closed at the firewall (the owner's decision, 2026-12-01):
  the tunnel is the sandbox's only way in over SSH, for the App, Uptime
  and Servers stacks alike, and 443 stays open for the uptime monitor,
  whose status page must answer when Cloudflare does not.
- When the tunnel, its connector, Access or sshd is down, the way in is
  Hetzner's console: its web console (the server's screen, signing in as
  `ops` needs a password it does not have, so use the rescue system), or
  the rescue system (Rescue in the server's page, then a reboot into it,
  with the administrators' key; the server's disk mounted from there).
  Neither needs Cloudflare or port 22. Opening port 22 again is one rule
  in the stage's `inbound` and `ssh: { via: "address" }`, then a deploy:
  but that deploy itself needs a way in, so a broken tunnel is mended
  from the console, or the rule added in Hetzner's console by hand and
  put back in code after.

## Production: a dedicated server

The server was ordered and installed by hand, and the stack never orders,
installs, reinstalls or reboots one. It declares:

- the server, looked up by its host name (`Server.lookup`), which reads and
  writes no state; declaring one fails with `ServerNotCreated`;
- its tags (`ServerTags`), the labels a person set in the console: the
  stack owns the tags it declares and keeps any other;
- its address's reverse DNS (`ReverseDns`), when the settings name one. Its
  forward record must exist first; destroying it gives the address back
  the hosting company's default name;
- the administrators' keys (`PEAL_ADMIN_SSH_PUBLIC_KEYS`) registered with
  the server's project, one `SshKey` each (`AdminKey-<label>`, the label
  from the key's body, Scaleway's IAM over `unstable/iam_v1alpha1`): the
  keys an install authorizes, from the console or the API. They change
  nothing on the running server;
- the system's own configuration (`Host`, `src/Host/`), applied over SSH
  (below).

### SSH to production

The Dedibox API has no firewall and no setting for a running server's
SSH: keys only at an install, the rescue system (a reboot, SSH with the
hosting company's password) and, on a server that has one, the BMC's
console for one address (`bmc` in the lookup's attributes). Whether port
22 is reachable is the host's ufw and sshd, which the configuration
below sets. Production keeps it closed: SSH rides the Environment
stack's SSH tunnel behind Access, whose connector is a container on the
host's network that the Environment stack runs (`app/CUTOVER.md`,
"SSH"). The settings' `ssh` says which way each server is reached (`{
via: "access", hostname }` for both today, `{ via: "address" }` for a
server reached on port 22), and the stack's output `sshTarget`
(`ssh://ops@ssh.peal.social`, or `ssh://ops@<address>`, `Redacted`) is
where the App stack's Docker context, and this stack's configuration,
sign in. The sandbox has been reached this way since 2026-12-01: its
App stack deploys and `Host`'s runs arrive at sshd from the loopback,
through the connector.

### The system's configuration

`Host` (`Peal.Host.Configuration`, `src/Host/Configuration.ts`, a
provider of Peal's own) runs one script as root over the operator's own
`ssh` (`~/.ssh/config`: the tunnel's `ProxyCommand`, `ControlMaster`, the
operator's keys and known hosts; `BatchMode`, so it never asks). Each
step is a shell check and the change that makes it so (`src/Host/Step.ts`,
the list in `src/Host/Steps.ts`): a plan runs the checks alone and shows
a server changed by hand as an update; a deploy changes only what fails
its check, checks it again, and the next deploy changes nothing. It
replaces the Ansible roles `system`, `ssh`, `docker`, `firewall` and
`peal_disks` on production:

- the host name and its line in `/etc/hosts`, cloud-init kept from
  rewriting them, UTC, the base packages, chrony, the image's idle units
  masked (`host.maskedUnits`);
- the baseline's files (`src/Host/Baseline.ts`, the first boot's too):
  the updates and `peal-reboot` with its timer, the journal's size,
  swappiness, sshd (`MaxSessions 100`, `MaxStartups 100:30:200`, local
  forwarding to the loopback alone; validated alone, then whole, then a
  reload, which keeps the open sessions), Docker's key (by its SHA-256),
  repository and pins;
- sshd's penalties sparing the SSH tunnel's address
  (`/etc/ssh/sshd_config.d/001-peal-penalties.conf`,
  `PerSourcePenaltyExemptList 127.0.0.1/32,::1/128`), written only where
  sshd has penalties (OpenSSH 9.8 and later: production's 10.2), and
  absent where it has none (the sandbox's 9.6, Ubuntu 24.04's, which
  refuses the keyword and would not start: so neither the shared sshd file
  nor the first boot holds it). Every client reaches sshd from 127.0.0.1,
  through the connector on the host's network, so sshd's default
  penalties, which close for a while every connection from an address that
  opened some without signing in, locked every operator and deploy out at
  once on 2026-12-02: a deploy's burst of Docker sessions, some cancelled
  before authentication, set them off six times in an afternoon, each
  longer than the last. Penalties stay on for any other address, should
  port 22 ever open;
- the swap file (`host.swapFile`, kept as the installer made it);
- `ops` in the `sudo` and `docker` groups (the deploys' Docker contexts
  run as `ops`), its password locked, its keys exactly
  `PEAL_ADMIN_SSH_PUBLIC_KEYS` (a key left out is revoked), sudo without
  a password; the installer's account removed (`host.imageUsers`), never
  the one the run signed in as;
- ufw refusing every incoming connection (`host.firewall`), the old
  rule for port 22 deleted;
- the disks' health (`host.diskHealth`): smartmontools and
  `peal-disk-health` every 15 minutes, posted into the App stack's
  collector through its container (it publishes no port), or to the old
  Compose stack's on the loopback until the cutover; the rules are the
  App stack's, the runbook `runbooks/failed-disk.md`;
- last, Docker Engine at its pinned versions with the baseline's daemon
  settings (local, rotated logs; no `live-restore`, which Docker refuses
  in swarm mode). Its change restarts the engine, which stops every
  container on it, SSH's connector among them. Where the engine ran with
  `live-restore`, the restart that drops it kills the containers left
  running and starts none of them again, `restart: unless-stopped` or
  not (production's old Compose stack, 2026-12-01): start them by hand
  (`app/CUTOVER.md`). It is written to a file
  and run by a transient unit 15 seconds after the run has returned
  (`detached`), and the next deploy's check confirms it;
- once the owner sets `host.ansibleLeftovers` to `removed`, after the
  cutover's rollback window: the main tunnel's host connector, the old
  backups' timers and scripts, `peal-compose`, the old Compose project's
  containers and `/srv/peal` (never a volume).

Destroying it changes nothing on the server. `test/Host.test.ts` runs the
whole script twice in an Ubuntu 24.04 container, with stand-ins for
systemd, apt, the network, sshd, ufw and swap (`test/HostShims.ts`): the
first run makes everything, the second changes nothing, a file changed by
hand shows as drift and comes back. It skips without Docker.

The first plan of a server shows `Host` as a creation, which runs nothing
on it: read what its first deploy would change with `bun
scripts/check-host.ts <stage>` (the checks alone, reading only; the keys
from `PEAL_ADMIN_SSH_PUBLIC_KEYS`, and `PEAL_HOST_TARGET` for a server
reached at its address). Every later plan runs the checks itself.

On the sandbox, a real Ubuntu 24.04 server, it ran on 2026-12-01: the
checks read 19 of 40 steps as drift (the first boot's files with other
headers or layout, `10-admin`, smartmontools, the masks, the hosts
line), the first deploy changed them and scheduled the engine's restart,
which came about 50 seconds after the deploy returned (its apt runs
first), stopped Docker for 19 seconds and had every service back within
a minute; the next plan and deploy changed nothing, and a journal limit
changed by hand showed as an update and came back. It found one fault,
fixed: the disks' report looked the collector's container up by the
swarm service's cut id and never found it. What only production proves:
ufw (`firewall: "deny-incoming"`), the installer's account, and RAID.

That is everything the Dedibox API changes on a running server without a
reinstall or a reboot that Peal uses. Left out, each for a reason:
`updateServer` (its host name is how the stack finds it; IPv6 changes the
system's network), failover addresses (Peal has none, and ordering one is a
paid resource), the backup space (`updateServerBackup`: Peal's backups go to
its own bucket), RAID, rescue, install and BMC operations (each reboots or
wipes), and monitoring, which the API does not offer.

`src/Dedibox/` is a provider of Peal's own over
`@distilled.cloud/scaleway` (`dedibox_v1`), as Alchemy's provider guide
shapes one: one resource per file with its provider, a `reconcile` that
observes the server, then writes only what differs, an idempotent
`delete`, and a `providers()` layer (`Providers.ts`). Nothing here has run
against the real API: there is no test account. A first live run must
prove that the lookup finds the server by its exact host name, that
`getServer` reports the installed system's architecture (`os.arch`) and the
public IPv4 address on a `normal` interface, that writing the tags changes
nothing else, and the reverse DNS's default after `delete` (an empty
string).

## Credentials, stages and state

- Hetzner: an API token of the project, read and write, named
  `peal-alchemy-stacks` in the console, stored in the Alchemy profile
  `peal` (`alchemy profile edit --profile peal --add Hetzner --method stored
  --set token=-`, the token on standard input). Revoke it in the console's
  Security › API tokens.
- Dedibox: the secret key of the IAM application `peal-alchemy-stacks`'s
  API key (policy `peal-alchemy-stacks`: `DediboxFullAccess` and
  `SSHKeysFullAccess` on the project `peal` only; it expires on
  2027-12-01), stored in the Alchemy profile `peal` through the stack's
  own auth provider (`src/Dedibox/AuthProvider.ts`: `alchemy profile edit
  --profile peal --add Scaleway --method stored --set secretKey=-`, the
  key on standard input), copied in Proton Pass (`Scaleway · production`).
  `SCW_SECRET_KEY` in the environment wins over the profile. Read when an
  operation first runs. The API lists servers only within a project:
  production's settings name it (`projectId`, the Organization's default
  project). Revoke it in the console's IAM › API keys.
- The administrators' keys: `PEAL_ADMIN_SSH_PUBLIC_KEYS`, kept in Proton
  Pass (`Admin SSH keys · production`) and referenced by
  `app/.env.production`, so a production plan or deploy runs as
  `ALCHEMY_STAGE=production ../app/node_modules/.bin/varlock run
  --inject vars --path ../app/ --filter PEAL_ADMIN_SSH_PUBLIC_KEYS --
  alchemy plan --stage production --profile peal`: Varlock resolves that
  one setting from the App stack's files and nothing else.

```sh
cd packages/peal-stacks/servers
alchemy plan --stage sandbox --profile peal
alchemy deploy --stage sandbox --profile peal
```

Any other stage is refused. The state is in Cloudflare's encrypted state
store, beside the Environment stack's, where the App and Uptime stacks
read it.

## What replaced Ansible

Nothing on either server needs the Ansible project
(`packages/peal-stacks/ansible`) any more but production's running
release, the old Compose stack, until the cutover (`app/CUTOVER.md`):

| Role | Replaced by |
| --- | --- |
| `peal_preflight` | The stacks' typed settings |
| `system`, `ssh`, `docker`, `firewall` | The sandbox's first boot; production's `Host` configuration, both from `src/Host/Baseline.ts` |
| `peal_disks` | `Host`'s disk-health steps; the App stack's `peal-raid-degraded` and `peal-disk-failing` rules |
| `cloudflared` | The main tunnel's connector is the App stack's `Tunnel` service; SSH's is the Environment stack's `SshConnector` container |
| `peal_runtime`, `peal_release` | The App stack, its settings and secrets from Proton Pass (`app/.env.production`, Varlock) |
| `peal_backup` | The App stack's backups' scheduler (`peal-server/src/Docker/Backups.ts`) |
| `uptime` | `peal-stacks-uptime` |
