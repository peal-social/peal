# The Environment stack

`peal-stacks-environment`: per-environment Cloudflare resources for stages `sandbox` and `production` (tunnel, hostnames, ingress routes, Access applications, sandbox uptime service token, EU R2 buckets + keys, production Turnstile widget and `cli` Worker).

- **Stage guard & order:** Refuses any stage except `sandbox` and `production`; stages differ only by `src/Settings.ts`. Reads `account` (`peal`), so deploy `account` first.
- **Routes (`src/Routes.ts`):** Single source of truth for Access bypass/application paths and `TunnelRoutes` (`Cloudflare.Tunnel.Configuration`). Add external paths there with a case in `test/Routes.test.ts`.
- **SSH connector (`src/SshConnector.ts`):** Owned by this stack (which holds `sshTunnelToken`), never `app` (whose deploy rides it). Runs `cloudflared` as a plain `networkMode: host` container over SSH (`ssh://ops@ssh.<domain>`, Docker context `peal-<env>-ssh-connector`; requires `ops` in `docker` group). `sshTunnel` modes: `none`, `standby`, `serving`.
  - Its container name embeds an image+command digest so upgrades start the new connector before removing the old one. Removing the old container may drop the deploy's own SSH session — re-run `deploy` (which rides the new connector) to finish cleanup.
  - Its pinned image digest must match `app`'s tunnel connector (`test/SshConnector.test.ts`).
- **Retiring protected hostnames:** Tunnels, hostnames, and R2 buckets are `RemovalPolicy.protect()`. Remove a hostname in two deploys: (1) move it to `retiredHostnames` (unprotected, no route or Access app) and deploy both stages; (2) remove it from `retiredHostnames` and deploy to delete the record.
- **R2 bucket keys & output hygiene:** Bucket keys are Cloudflare account tokens (`id` = access key ID, `SHA-256(value)` = secret) shown only once at creation (pre-existing keys cannot be adopted). `deploy` prints outputs (tokens and keys) in clear — redirect or clear terminal output, never commit it. Read back with `bunx alchemy state read Environment/<stage>/output --profile peal`.
- **`cliHost` (`src/CliHost.ts`):** Production `cli` Worker redirecting `/install.sh`, `/install.ps1`, and `/` (for curl/Wget/PowerShell; browsers go to docs) to the latest GitHub release (`test/CliHost.test.ts`).
- **Tunnel drift & secret rotation:**
  - Never repair `configSrc` drift on `Tunnel`.
  - Changing `tunnelSecret` in Alchemy replaces the tunnel (blocked by protection). Rotate in place instead:
    1. `cf tunnels edit <id> --tunnel-secret "$(openssl rand -base64 32)"`
    2. Run a **plain** `bunx alchemy deploy --stage <stage> --force --profile peal` — **never** `--include Tunnel` (that updates the resource but leaves stale `tunnelToken` in stack outputs, breaking `app`'s connector).
    3. Verify the hash of `cf tunnels token get <id>` matches `tunnelToken` from state (piped to a hash, never printed) before deploying `app`.
- **Tests:** Record against `account`'s `Recording.ts`; `test/{sandbox,production}-resources.ts` pin every resource.

## Deploying

```sh
cd packages/peal-stacks/environment
bunx alchemy plan --stage sandbox --profile peal
bunx alchemy deploy --stage sandbox --profile peal
bunx alchemy drift --stage sandbox --profile peal
```
