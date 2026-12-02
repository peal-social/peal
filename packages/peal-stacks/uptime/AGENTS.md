# The Uptime stack

`peal-stacks-uptime`: Peal's uptime monitor, which replaces the Ansible
role `uptime`. One stage, `peal`, deployed to the sandbox's server (the
Servers stack's `sandbox` stage), beside the App stack's `sandbox` stage:

- the monitor, a Gatus (`peal-uptime-monitor`): every check of production
  and the sandbox through Cloudflare as people reach them, each name's
  certificate and DNS through a public resolver outside Cloudflare, and
  the alerts. Its dashboard is on the
  server's loopback, port 18080: `ssh -L 18080:127.0.0.1:18080 ops@<server>`;
- the status page, a Gatus of its own (`peal-uptime-status`): production's
  five customer-facing checks, with no URL, error, alert or secret, in
  Peal's design (`files/status.css`, the web app's mark, Geist);
- Caddy (`peal-uptime-caddy`), the one container that publishes a port to
  the world, 443: `status.peal.social` serves the status page, read-only;
  `uptime.peal.social` takes an environment's heartbeats, where one sends
  them (`POST /api/v1/endpoints/<group>_alerting-heartbeat/external`; none
  does today), and answers 404 to anything else. Certificates by TLS-ALPN, so port 80 stays closed.

Plain containers, not swarm services: they publish on the loopback where
they should, and take a read-only root, no capability, no new privilege
and a memory limit (128 MiB each). Their configurations are generated
(`src/Gatus.ts`, `src/Caddyfile.ts`) and built into small images on the
server's engine, tagged by their content, so a deploy that changes nothing
builds and restarts nothing. Its providers (`src/Providers.ts`) carry the
App stack's `SteadyBuilds` (`peal-server/Docker/SteadyBuild`): without
BuildKit's default attestations, which record the build's time, a plan
that changes nothing shows no image to update.

## Its names and Cloudflare

`uptime.peal.social` (A and AAAA) and `status.peal.social` (a CNAME to it)
are the Account stack's records, not proxied by Cloudflare, so the status
page answers when Cloudflare does not. Their addresses are the Account
stack's secret settings `PEAL_UPTIME_IPV4` and `PEAL_UPTIME_IPV6`: if the
server's addresses change (a replacement, the Servers stack's guide), those
settings and that stack follow.

## Settings

- `src/Settings.ts`: what is checked and how, from the role's defaults and
  `group_vars/uptime`. An environment behind Access (the sandbox) is checked
  with its uptime service token, the Environment stack's output
  (`uptimeAccessToken`), whose secret that stack rotates when it bumps
  `uptimeTokenVersion`.
- No environment sends a heartbeat (`heartbeat` in `src/Settings.ts`):
  production's Grafana sent one until the App stack left Grafana for Axiom
  (2026-12-02), where the Telemetry stack's `silent` monitor alerts when a
  stage's records stop. An environment whose own alerting sends one again
  gets a token generated here (`Alchemy.makeRandom`), kept in this stack's
  encrypted state, and given to it (the stack's output
  `productionHeartbeatToken` for production, read with `alchemy state read
  Uptime/peal/output --reveal`). The deploy that turned production's off
  deleted its token.
- The alerting credentials, secret settings read at deploy from the
  operator's environment, each optional:
  - `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`: alerting on. Without this
    pair the monitor checks and shows, and alerts no one;
  - `SANDBOX_TELEGRAM_BOT_TOKEN` and `SANDBOX_TELEGRAM_CHAT_ID`: the
    sandbox's alerts in its own chat;
  - `SLACK_ALERTS_WEBHOOK_URL`, `SLACK_SANDBOX_ALERTS_WEBHOOK_URL`: the same
    alerts on Slack, production's and the monitor's own, and the sandbox's.

  The values are in the owner's vault (the Ansible project's
  `uptime_credentials`); they reach the monitor's container environment.
- `PEAL_UPTIME_DOCKER_HOST` (optional): `ssh://ops@<host>` for the server's
  engine, to reach it another way; without it, where the Servers stack
  says SSH reaches the server (its `sshTarget`, `src/DockerHost.ts`):
  `ssh://ops@sandbox-ssh.peal.social`, through SSH's own tunnel and
  Access, since port 22 is closed at the sandbox's firewall. When the
  tunnel is down, the way in is Hetzner's console (the Servers stack's
  guide).

## Deploying

```sh
cd packages/peal-stacks/uptime
alchemy plan --stage peal --profile peal
alchemy deploy --stage peal --profile peal
```

After the Servers stack's `sandbox` stage and the Environment stack's
`sandbox` stage. The data volumes (the monitor's history, Caddy's
certificates) are retained when the stack is destroyed.

## What it can no longer tell apart

The monitor shares a machine with the sandbox (the owner's choice,
2026-11-30), and so with its provider, its city and its network. It is
still apart from production, which it watches. What that costs:

- an outage of the sandbox's server, its provider or its network silences
  the monitor and the status page with it, and nothing reports that: the
  status page is down, and the sandbox's own alerts too;
- the sandbox's checks go out and come back through Cloudflare, but a
  failure of the sandbox caused by the server's own load (a deploy's
  builds, a full disk) also slows the monitor, so a slow check of
  production may be the monitor's machine, not production;
- a deploy of the App stack's sandbox stage loads the server it runs on:
  the monitor's response times are not to be read during one.

The platform watch (the role's `peal-platform-watch` timer, which posted
platforms' changelog changes to Slack) is not ported.
