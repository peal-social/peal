# The Servers stack

`peal-stacks-servers`: Peal's two servers (`sandbox` on Hetzner Cloud `cx23` via `@alchemy.run/hetzner`; `production` on Scaleway Dedibox via `src/Dedibox/` over `@distilled.cloud/scaleway`). Refuses any stage except `sandbox` and `production`.

- **Outputs (`src/Stack.ts`):** Exposes `arch` (checked by `app` before deploy — Postgres backups require matching architecture) and `Redacted` `sshTarget` (`ssh://ops@sandbox-ssh.peal.social` or `ssh://ops@ssh.peal.social`).
- **Shared baseline:** `src/Host/Baseline.ts` defines the system files, sshd config, and pinned Docker versions used by both sandbox first-boot and `Host` (`test/Host.test.ts` keeps them in sync).

## Sandbox (Hetzner Cloud)

- Declares `AdminKey`, cloud `Firewall` (HTTPS 443 + ping only; port 22 closed), `Server` (`deleteProtection: true`, Alchemy bootstrap off), and `Host`. Adds no paid resources (no volumes/snapshots/extra IPs).
- **Never edit a dated `first-boot.<date>.yaml`** (its hash is pinned in tests). Hetzner's provider **replaces** the server on any `userData` diff (wiping disk, backups, and IPs, which requires updating `PEAL_UPTIME_IPV4`/`IPV6` in `account` and redeploying `app`/`uptime`). `deleteProtection` blocks accidental replacement; if `plan --stage sandbox` unexpectedly shows `Server` replaced, never deploy it.
- **Intentional rebuild:** Edit `first-boot.yaml` or `PEAL_ADMIN_SSH_PUBLIC_KEYS`, set `firstBoot: "next"`, temporarily set `deleteProtection: false`, replace, then freeze to `first-boot.<date>.yaml` and remove unused revisions.

## Production (Scaleway Dedibox)

- **Lookup only:** `Server.lookup` finds the server by hostname; declaring `Server` fails with `ServerNotCreated`. The stack never orders, installs, reinstalls, or reboots a dedicated server.
- Declares `ServerTags`, `ReverseDns` (forward DNS must exist first), IAM `SshKey`s (`PEAL_ADMIN_SSH_PUBLIC_KEYS`, used only at OS install), and `Host`.

## Host configuration (`Peal.Host.Configuration`)

- `src/Host/` runs idempotent check/apply steps as root over the operator's `~/.ssh/config` (`ProxyCommand cloudflared access ssh`, `ControlMaster`, `BatchMode`). Destroy is a no-op on the server.
- First plan on a server shows `Host` as `create` without running checks — inspect drift first with `bun scripts/check-host.ts <stage>`. Tested in an Ubuntu 24.04 container (`test/Host.test.ts`, skips without Docker).
- **OpenSSH ≥ 9.8 guard:** `/etc/ssh/sshd_config.d/001-peal-penalties.conf` (`PerSourcePenaltyExemptList 127.0.0.1/32,::1/128`) is written only on OpenSSH ≥ 9.8 (production 10.2) so tunnel-proxied Docker SSH bursts don't trigger per-source lockouts. Never put it in shared sshd config or first boot — sandbox's OpenSSH 9.6 rejects the directive and refuses to start.
- **Docker restart & no `live-restore`:** Never enable `live-restore` (Docker refuses it in Swarm mode). Docker config/version updates schedule a detached transient systemd unit to restart Docker 15 seconds after the SSH run returns (restarting Docker stops `SshConnector`); confirm on the next plan/deploy.
- **Port 22 closed:** Both servers block port 22 (Hetzner firewall / `ufw`); SSH rides `environment`'s SSH tunnel. If the tunnel, Access, or sshd is down, recover via Hetzner console/rescue (sandbox) or Scaleway rescue/BMC (production).

## Credentials & deploying

- Store Hetzner API token (`--add Hetzner`) and Scaleway `secretKey` (`--add Scaleway`, or `SCW_SECRET_KEY` env) in Alchemy profile `peal`.
- Production reads `PEAL_ADMIN_SSH_PUBLIC_KEYS` from `app/.env.production` via Varlock:

```sh
cd packages/peal-stacks/servers
# Sandbox
bunx alchemy plan --stage sandbox --profile peal
bunx alchemy deploy --stage sandbox --profile peal

# Production
ALCHEMY_STAGE=production ../app/node_modules/.bin/varlock run --inject vars --path ../app/ --filter PEAL_ADMIN_SSH_PUBLIC_KEYS -- \
  alchemy plan --stage production --profile peal
```
