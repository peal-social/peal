# Live Verification, Deploy Order & Local Telemetry

Observability changes are **not done** until verified against live telemetry
(sandbox first, then production).

## Stack deploy order & rules

Always run `plan` before `deploy`, deploy **`sandbox` first**, verify live on
`sandbox`, and only then deploy **`production`**:

1. **`peal-stacks-telemetry`** (must deploy before `app` so `ingestToken` and
   monitors/dashboards exist):
   ```sh
   cd packages/peal-stacks/telemetry
   ALCHEMY_STAGE=sandbox bunx varlock run --inject vars -- alchemy plan --profile peal
   ALCHEMY_STAGE=sandbox bunx varlock run --inject vars -- alchemy deploy --profile peal
   ```
   (Repeat with `ALCHEMY_STAGE=production` after sandbox verification.)
2. **`peal-stacks-servers`** (updates host systemd timers like
   `peal-container-health.timer` and `peal-disk-health.timer`):
   - Plan and deploy through Varlock for `sandbox` first, then `production`.
3. **`peal-stacks-app`** (builds images with BuildKit secret source-map upload,
   updates collector + services, and runs `scripts/deploy-marker.ts` to record
   the Axiom deploy annotation):
   - Sandbox: `cd packages/peal-stacks/app && sh scripts/sandbox.sh deploy` then
     `sh scripts/sandbox.sh smoke`
   - Production: `cd packages/peal-stacks/app && sh scripts/production.sh deploy`
     then `sh scripts/production.sh smoke`
4. **`peal-stacks-uptime`** (stage `peal` — Gatus, status page, and Cloudflare
   `peal-uptime-canary`):
   ```sh
   cd packages/peal-stacks/uptime
   ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy plan --profile peal
   ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy deploy --profile peal
   ```

### Axiom token & secret rules

- **Never** set `AXIOM_URL` or `AXIOM_ORG_ID` when calling Axiom's management
  API (`https://api.axiom.co`).
- Deploy tokens (`peal-deploy-sandbox` / `peal-deploy-production`) require
  **Dashboards (CRUD)** and **Annotations (CRUD)** in addition to datasets,
  monitors, notifiers, and tokens.
- Rotating `ingestToken` in `peal-stacks-telemetry` requires redeploying the
  matching `peal-stacks-app` stage.
- **Never** print, echo, log, or commit `AXIOM_TOKEN`, `AXIOM_INGEST_TOKEN`,
  `POSTHOG_CLI_API_KEY`, Telegram webhook URLs, or `alchemy state read --reveal`.
- **SSH is strictly read-only** (`ops@sandbox-ssh.peal.social`,
  `ops@ssh.peal.social`): inspect `docker service ls`, `systemctl is-active`,
  and container logs/files; never mutate server config over SSH. (If a removed
  Docker volume is held by an exited container from a prior release, pruning
  exited containers before re-running stack deploy is the only cleanup needed.)

## Exact Axiom EU query endpoints

Do **not** confuse the two Axiom query endpoints:

- **APL (traces & logs)**:
  `POST https://api.axiom.co/v1/datasets/_apl?format=tabular`
  with `{ "apl": "..." }`
- **MPL (metrics — EU Central 1 edge)**:
  `POST https://eu-central-1.aws.edge.axiom.co/v1/query/_mpl`
  with `{ "mpl": "...", "startTime": "<ISO>", "endTime": "<ISO>" }`
  (Using `api.axiom.co/v1/query/_mpl` or `/v1/datasets/_mpl` fails!)
- **Deploy annotations**:
  `GET https://api.axiom.co/v2/annotations?datasets=peal-<stage>-traces`

## Mandatory post-deploy live verification checklist

Run all five checks on `sandbox`, then on `production` (replace `<stage>` with
`sandbox` or `production` and `<sha12>` with the 12-char deployed commit SHA):

1. **Smoke & public health endpoints**:
   - `sh scripts/<stage>.sh smoke` exits `0` (all checks pass).
   - `https://app.peal.social/api/ready` -> `204`,
     `https://app.peal.social/healthz` -> `204`,
     `https://status.peal.social/` -> `200`, and every endpoint in
     `https://status.peal.social/api/v1/endpoints/statuses` has `success=true`.
2. **Host & Swarm runtime (read-only SSH)**:
   - `docker service ls` shows all services healthy (`1/1`, `2/2` runners;
     note `app-postgresbackups` has a 30m `StopGracePeriod` during rollout).
   - `systemctl is-active peal-container-health.timer` returns `active`.
   - Collector service logs over the last 3–5 minutes show **0** warnings/errors.
3. **Axiom EU traces & logs (APL)**:
   - Traces and logs arrive for `tostring(["service.version"]) == "<sha12>"`
     across `peal-api`, `peal-runner`, and `peal-web`.
   - **0 untraced leaks**: no spans for `/api/health`, `/api/ready`, `/healthz`,
     `/api/l/*`, `/l/*`, or unsubscribe paths.
   - **0 query-string leaks**: no traces or logs where `attributes.http.route`
     or `attributes.url.path` contains `?` or where `attributes.url.query` is
     populated on the new version.
   - `answered` logs carry `attributes.http.route`, `attributes.peal.surface`,
     `attributes.duration_ms`, and `trace_id`.
   - Deploy annotation exists for `<sha12>` on `peal-<stage>-{traces,logs,metrics}`.
4. **Axiom EU metrics (MPL on `eu-central-1.aws.edge.axiom.co`)**:
   - Non-empty series for `peal_service_running`, `peal.http.requests`,
     `peal.cron.runs`, `peal.process.starts`, and `postgresql.backends`.
5. **PostHog EU source maps (production)**:
   - `posthog-cli --host https://eu.i.posthog.com api call --project-id 356475 error-tracking-symbol-sets-list '{}'`
     shows the active symbol set with `has_uploaded_file: true`,
     `failure_reason: null`.
   - Live JS asset (`https://app.peal.social/assets/index-*.js`) returns `200`
     and ends with `//# chunkId=<ref>` matching the PostHog symbol set.
   - `https://app.peal.social/assets/index-*.js.map` returns `404` and
     `/app/packages/peal-web/dist/client` inside the running `Web` container has
     **0** `*.map` files.

## Local development telemetry (opt-in)

Local telemetry is off by default so `peal-stacks-dev` stays fast and light in
CI. Keep `peal-dev-otel-lgtm` strictly opt-in in both
`packages/peal-stacks/dev/src/Services.ts` and
`packages/peal-stacks/dev/scripts/wait.ts` so default `peal-stacks-dev:up`
never starts or waits on it. Opt in locally when developing or debugging OTel
instrumentation:

```sh
PEAL_DEV_TELEMETRY=on bun nx run peal-stacks-dev:up
```

Default ports (`packages/peal-stacks/dev/src/Settings.ts`):

- Grafana UI (`peal-dev-otel-lgtm`): `http://127.0.0.1:13000` (`PEAL_OTEL_UI_PORT`)
- OTLP/HTTP receiver: `http://127.0.0.1:14318` (`PEAL_OTEL_HTTP_PORT`)
- OTLP/gRPC receiver: `127.0.0.1:14317` (`PEAL_OTEL_GRPC_PORT`)

Point local processes at it with:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:14318 bun nx run peal-server:dev
```
