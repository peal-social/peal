# The Servers stack

`peal-stacks-servers`: Peal's two servers, one stage each, which differ by
their settings alone (`src/Settings.ts`):

| Stage | Hosting | What the stack does |
| --- | --- | --- |
| `sandbox` | a Hetzner Cloud server (`cx23`, Nuremberg), with `@alchemy.run/hetzner` | declares it whole: the server, its first boot, the administrators' SSH key and its firewall |
| `production` | a dedicated server at Scaleway's Dedibox offer | looks it up by host name, sets its tags and reverse DNS |

Its typed handle (`src/Stack.ts`) gives the App and Uptime stacks the
server's address, kept `Redacted`, and its architecture, which the App
stack checks before it deploys: PostgreSQL restores a backup only on the
architecture it was taken on. Both stages answer the same outputs.

## The sandbox: a Hetzner Cloud server

`src/Hetzner/Sandbox.ts` declares:

- `AdminKey`: the first administrator's public key, registered with the
  project (`peal-sandbox-admin`);
- `Firewall` (`peal-sandbox`) in front of the server's public addresses:
  SSH (22, keys only), HTTPS (443, the uptime monitor's Caddy) and ping,
  nothing else. It replaces ufw: a cloud firewall filters before the
  server, and a port Docker publishes cannot pass it;
- `Server` (`peal-sandbox`): `cx23`, `ubuntu-24.04`, `nbg1`, with
  `deleteProtection` on, Alchemy's own bootstrap off (no Node, no deploy key
  of Alchemy's), and the first boot `src/Hetzner/first-boot.yaml`.

The server was not made by this stack: it existed in the project, and was
wiped on 2026-11-30 by Hetzner's in-place rebuild (same id, same two
addresses, its paid backup option kept) with this first-boot script, then
adopted (`--adopt`). The stack adds no paid resource: no volume, snapshot,
extra address or load balancer, and it never turns the backup option on or
off (the provider has no such prop; it stays as the console set it).

### The first boot

`first-boot.yaml` (cloud-init) does what the Ansible roles `system`, `ssh`,
`docker` and `firewall` did, as far as a first boot can:

- the `ops` account, with the administrators' keys
  (`PEAL_ADMIN_SSH_PUBLIC_KEYS`, one per line, read at deploy from the
  operator's environment, as the inventory kept them out of Git), no
  password, sudo without one, in the `docker` group;
- root's logins and password sign-in off, sshd's settings of the `ssh`
  role, but for port forwarding: `local`, to the server's loopback alone
  (`PermitOpen 127.0.0.1:*`), for the operators' door and the monitor's
  dashboard;
- UTC, chrony, the security updates every day, the reboot an update asks
  for at 03:30 (`peal-reboot`, without the RAID check a cloud server has
  no use for), a 2 GiB swap file, the journal at 500 MB;
- Docker Engine and its plugins from Docker's repository, its key checked
  by its SHA-256, pinned at the `docker` role's versions for noble; the
  engine's logs local and rotated (10 MB, 3 files). `live-restore` is left
  out: Docker refuses it in swarm mode, which the App stack runs.

### What a first boot cannot keep up

cloud-init runs once. A new administrator's key, a removed one, a changed
package policy, a Docker bump, an sshd change: none reaches a running
server by deploying this stack. The answer is to rebuild the server from
the script, not to change the server by hand:

1. change `first-boot.yaml` or `PEAL_ADMIN_SSH_PUBLIC_KEYS`;
2. `alchemy plan --stage sandbox` shows `Server` replaced: Alchemy's
   Hetzner provider replaces a server whose first boot changed (delete,
   then create under the same name);
3. a replacement deletes the server's disk, its backups and its two
   addresses, and gives it new ones: the uptime names' records
   (`PEAL_UPTIME_IPV4`, `PEAL_UPTIME_IPV6`, the Account stack) must follow,
   and the App and Uptime stacks be deployed again. `deleteProtection`
   refuses it until a person sets it to `false` and deploys.

One exception was made on 2026-11-30: sshd's `MaxSessions 100` and
`MaxStartups 100:30:200`, which a deploy's burst of SSH sessions needs,
were added to the script and copied by hand onto the running server
(`/etc/ssh/sshd_config.d/000-peal.conf`, checked with `sshd -t`, then a
reload). The running server matches the script, but the stack's state
holds the script it adopted, so `plan --stage sandbox` shows `Server`
replaced until the next rebuild: do not deploy that plan.

Hetzner's own rebuild (`POST /servers/{id}/actions/rebuild` with
`user_data`) keeps the id, the addresses and the backups; it is what wiped
the server the first time. The stack has no resource for it: done that
way, deploy the stack afterwards with the same script, which then plans
no change.

### The departure from the old rule

The old rule was "no inbound port, SSH included: the tunnel is the one
entry", with the tunnel's connector a systemd unit on the host. The App
stack now runs the connector as one of its services, and deploys over SSH:
SSH through the tunnel could not bring up the first deploy, nor a deploy
that fixes a broken connector. So port 22 is open, to keys only (the
firewall and sshd), and so is 443, for the uptime monitor, whose status
page must answer when Cloudflare does not.

## Production: a dedicated server

The server was ordered and installed by hand, and the stack never orders,
installs, reinstalls or reboots one. It declares:

- the server, looked up by its host name (`Server.lookup`), which reads and
  writes no state; declaring one fails with `ServerNotCreated`;
- its tags (`ServerTags`), the labels a person set in the console: the
  stack owns the tags it declares and keeps any other;
- its address's reverse DNS (`ReverseDns`), when the settings name one. Its
  forward record must exist first; destroying it gives the address back
  the hosting company's default name.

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
- Dedibox: `SCW_SECRET_KEY` from the operator's environment, read when an
  operation first runs.
- The administrators' keys: `PEAL_ADMIN_SSH_PUBLIC_KEYS`.

```sh
cd packages/peal-stacks/servers
alchemy plan --stage sandbox --profile peal
alchemy deploy --stage sandbox --profile peal
```

Any other stage is refused. The state is in Cloudflare's encrypted state
store, beside the Environment stack's, where the App and Uptime stacks
read it.

## What stays with Ansible (production)

A dedicated server has no first-boot script the stack could hand
accounts, sshd or Docker's installation to, so on production the roles
that set up the machine stay in `packages/peal-stacks/ansible`. The roles
that deployed Peal onto it are made unnecessary by the App stack; on the
sandbox, the first boot replaces `system`, `ssh`, `docker` and `firewall`.

| Role | With the App and Servers stacks | Why |
| --- | --- | --- |
| `peal_preflight` | Stays, smaller | Its checks of the host's inventory (placeholders, the SSH keys) stay; its checks of the server's settings (short-link host, outbound hosts, Postgres's sizes, the blog's bucket) become the App stack's typed settings |
| `system` | Stays (production) | Host name, time, unattended upgrades and the reboot that waits for a healthy RAID, swap, the journal's size |
| `ssh` | Stays (production) | The `ops` account, its keys, sshd's settings: the App stack deploys over that SSH |
| `docker` | Stays (production) | Docker's installation, pinned; the App stack then makes the swarm on it |
| `cloudflared` | Stays, for SSH only (production) | The connector that carries SSH must not depend on a stack deployed through it |
| `firewall` | Stays (production) | ufw. The App stack publishes no port on a server, since a port the swarm publishes passes ufw |
| `peal_runtime` | Made unnecessary | Its secrets are Alchemy's (`makeRandom`) or the operator's settings; `peal-compose` and `/srv/peal` are gone. Left to place: the privacy declaration file it wrote |
| `peal_release` | Made unnecessary | `alchemy deploy --stage <environment>` builds on the server's engine and rolls each service. Left to place: the GitHub release and the changelog's posts |
| `peal_backup` | Stays, to adapt | Its timers run pgBackRest inside Postgres's container, now a swarm task, and post their gauges to the collector's loopback, which the App stack no longer publishes |
| `peal_disks` | Stays, to adapt | smartmontools and the RAID gauges: the same collector address to change |
| `uptime` | Replaced by `peal-stacks-uptime` | The monitor runs on the sandbox's server, as a stack |
