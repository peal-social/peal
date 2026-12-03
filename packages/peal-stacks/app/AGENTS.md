# The App stack

`peal-stacks-app`: Peal's server, Postgres, pgBackRest backups, cluster runners, OTel collector, and fronts on a one-node Docker Swarm (`alchemy.run.ts`, `src/App.ts`, `src/Stack.ts`). Stages differ only by typed settings in `peal-server/src/Docker/Settings.ts`:

| Kind | Stage | Engine | State |
| --- | --- | --- | --- |
| local | `live_<user>_<folder>` (`scripts/stage.sh`) | current Docker context | `.alchemy/` |
| `sandbox` | `sandbox` | `servers:sandbox` `sshTarget` (`ssh://ops@sandbox-ssh.peal.social`) | Cloudflare |
| `production` | `production` | `servers:production` `sshTarget` (`ssh://ops@ssh.peal.social`) | Cloudflare |
| `self-host` | any (`PEAL_STAGE_KIND=self-host`) | `PEAL_DOCKER_HOST` or current context | `.alchemy/` |

`self-host` reads `PUBLIC_URL` and `MAIL_FROM` (optional `SHORT_LINK_BASE`, `SITE_URL`, `DOCS_URL`), needs no other stacks, and runs Caddy (`src/Proxy.ts`) publishing ports 80/443 in front of `peal-web` (which forwards `/api/*` and `/.well-known/oauth-*` to `PealApi`).

## Local stages

- Never run `alchemy` directly for a local stage — use the Nx targets, which derive the checkout's stage name:
  ```sh
  bun nx run peal-stacks-app:plan
  bun nx run peal-stacks-app:deploy
  bun nx run peal-stacks-app:destroy
  ```
- Local stages share the machine's Swarm (adopted on deploy, left intact on destroy). **Destroy your stage before deleting a worktree** — its state lives in `.alchemy/` here.
- Local stages run `DevServices.ts` (Mailpit, SeaweedFS, stripe-mock) using `devImages` from `peal-stacks-dev` and enable test routes/fakes (`peal_test.fakes` in Postgres; fake inbox/site stay in-memory per process).

## Server stages (`sandbox`, `production`)

- **Deploy order:** Deploy `environment`, `servers`, and `telemetry` for the same stage first (`app` reads tunnel token, blog/backups R2 buckets, Turnstile keys, server `arch` which must be `amd64`, and Axiom `ingestToken`).
- **Commands:** Always plan and deploy through the wrapper scripts from this folder:
  - `sh scripts/sandbox.sh plan|deploy`
  - `sh scripts/production.sh plan|deploy|smoke|release|post <tag>`
- **Secrets safety:** Server stages generate Peal's internal secrets (`StageSecrets`) in state unless provided via env. **Never deploy `sandbox` without its Proton Pass secrets** (`.env.sandbox`, `App stack · sandbox`) — otherwise Alchemy generates new secrets, signing everyone out and breaking encrypted tokens and wrapped keys. Keep a Proton Pass copy of state-generated secrets (`bun scripts/keep-secrets.ts <stage>`).
- **Images (`RepositoryImage.ts`):** Images from `packages/peal-docker` (`web`, `static`, `docs`, `blog`) are tagged from committed `HEAD` trees; **uncommitted changes in image sources are refused**. Images build locally for `amd64` and ship over SSH (`ShippedImage`), never built on the server. `ServerPrune` runs on every deploy (`SteadyBuilds` strips BuildKit attestations so an unchanged plan shows only `ServerPrune`).
- **Tunnel connector (`src/Tunnel.ts`):** Runs from `environment`'s token with remote ingress (`TunnelRoutes`). Pass `PEAL_TUNNEL_CONNECTOR=off` when deploying beside another active connector for the same tunnel — two connectors split traffic.
- **Settings binding:** Every setting the server reads must be bound on both Api and runners via `peal-server/src/Docker/RunnerSettings.ts` (`test/StageProcesses.test.ts` fails otherwise).
- **Sandbox vs production:**
  - `sandbox` has no `RESEND_API_KEY`, so mail goes to Mailpit (`MailCatcher`), reachable with the Api via the loopback operators' door (`src/Door.ts`: `ssh -N -L 13000:127.0.0.1:13000 -L 13002:127.0.0.1:13002 ops@<server>`).
  - `production` uses Resend, runs all fronts (including docs server with Anthropic), has no door, and publishes a GitHub release + changelog posts on deploy.
- **Telemetry:** Server stages run an OTel collector (`src/Collector.ts`) exporting to Axiom (`telemetry` stage's `ingestToken`, passed via env, never config file) plus optional `PEAL_TELEMETRY_OTLP_ENDPOINT`. Stages with neither run no collector. Alerting lives in `telemetry` (`peal-server/test/MonitoredSignals.test.ts` ties signal names).
- **Backups:** pgBackRest archives WAL continuously and `PostgresBackups` takes weekly full / daily differential backups to R2 (`/app-stack`), encrypted with `PEAL_BACKUP_CIPHER_PASS` (keep a copy in Proton Pass — backups are unreadable without it). Drill with `bun scripts/restore-drill.ts <stage>`; real restore in [`runbooks/restore-database.md`](runbooks/restore-database.md).

## Production release & rollback

- `sh scripts/production.sh deploy` runs `scripts/app-release.ts`: `check` before deploy (verifies `gh` push access and that `HEAD` is on GitHub), then `publish` after deploy (creates dated UTC tag/release without marking `latest`, posts changelog entries with `Idempotency-Key: changelog-<slug>-<account>`).
- Release is skipped on `sandbox`, rollbacks (commit already in newest release), `PEAL_TUNNEL_CONNECTOR=off`, or `PEAL_PUBLISH_RELEASE=off`. Re-run interrupted steps with `sh scripts/production.sh release` or `post <tag>`.
- **Rollback:** Check out the previous commit in a worktree and run `plan`/`deploy`. **Migrations are forward-only** — before rolling back past a migration, verify earlier code tolerates the current schema or restore the database first ([`runbooks/restore-database.md`](runbooks/restore-database.md), media sweeps off).

## Alchemy `Docker.Service` limitations

- **No memory limit, tmpfs, `no-new-privileges`, or dropped caps:** Read-only services use scratch volumes. Processes self-bound memory via `peal-server/src/Docker/Memory.ts` (reads engine RAM once via `docker info` at plan; `test/Memory.test.ts` pins 4 GB / 32 GB budgets; plan fails if server RAM is below floors).
- **No loopback-only publish:** Swarm services publish on all interfaces, so server stages publish nothing. Host disk-health metrics (`peal-disk-health`) post into the collector via `docker exec`.
- **Space-joined `command`:** Updates join `command` with spaces and re-split as shell words — never put spaces inside a single argument (scheduler reads its script from env; `archive_command` is set via SQL).
- **Runner pool:** Joins one network (collector shares Postgres's) and cannot use a read-only root.
- **No Swarm secrets:** Passwords/secrets travel in service environments (readable via `docker service inspect`).
