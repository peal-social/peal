# The Uptime stack

`peal-stacks-uptime`: external uptime monitoring and public status page deployed to the sandbox server beside `app:sandbox`, plus an independent Cloudflare Workers Cron canary (`peal-uptime-canary`) outside the sandbox host.

- **Stage guard & deploy order:** Stage `peal` only; deploy after `servers:sandbox` and `environment:sandbox` (reads `servers:sandbox` `sshTarget` unless `PEAL_UPTIME_DOCKER_HOST` is set, and `environment:sandbox` `uptimeAccessToken` for sandbox Access checks).
- **Plain containers & steady builds:** Runs plain Docker containers (not Swarm, so they enforce loopback publish, read-only root, dropped caps, `no-new-privileges`, and 128 MiB memory limits): `peal-uptime-monitor` (Gatus on loopback `:18080`), `peal-uptime-status` (public status page), and `peal-uptime-caddy` (publishes `:443` only, TLS-ALPN). Uses `SteadyBuilds` (`peal-server/Docker/SteadyBuild`) so unchanged deploys build and restart nothing.
- **Independent external dead-man's-switch (`CanaryWorker.ts`):** Runs every 5 minutes (`*/5 * * * *`) on Peal's Cloudflare account (free tier, zero new sub-processor) completely outside the Hetzner sandbox server, probing `https://app.peal.social/api/ready`, `https://status.peal.social/`, and Gatus's `/api/v1/endpoints/statuses` so a sandbox host outage never silences uptime monitoring. Retries once before alerting Slack and Telegram with probe names and HTTP statuses only (zero PII or response bodies).
- **Unproxied DNS:** `uptime.peal.social` and `status.peal.social` are unproxied Account stack records (`PEAL_UPTIME_IPV4`/`IPV6`) so the status page stays up if Cloudflare is down. Update `account` if the sandbox server's IPs change.
- **Varlock required:** Always plan and deploy through Varlock (`.env.peal`) — running without the optional alerting env vars (`TELEGRAM_*`, `SANDBOX_TELEGRAM_*`, `SLACK_*`) strips alerts from the monitor and canary configuration.
- **Volumes:** Data volumes (monitor history, Caddy certificates) are retained on destroy.

## Deploying

```sh
cd packages/peal-stacks/uptime
ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy plan --profile peal
ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy deploy --profile peal
```
