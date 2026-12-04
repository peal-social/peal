# Privacy, Security & Cost Guardrails

## EU residency & legal retention caps

- Axiom datasets (`peal-<stage>-{traces,logs,metrics}`) must live at
  `https://eu-central-1.aws.edge.axiom.co` (Frankfurt).
  `packages/peal-stacks/telemetry/src/Telemetry.ts` aborts deploy before minting
  ingest tokens if any dataset is placed outside `edgeUrl`.
- Retention caps in `packages/peal-stacks/telemetry/src/Settings.ts` must never
  exceed `packages/peal-contract/src/data-processing.ts` (`traces`: 14 days,
  `logs`: 30 days, `metrics`: 30 days).
- PostHog error tracking and source maps stay strictly in PostHog EU
  (`https://eu.i.posthog.com`, `$geoip_disable: true` in
  `packages/peal-web/src/measurement/exceptions.ts`). Do not introduce a new
  error-tracking sub-processor without explicit owner approval and EN/FR legal
  updates.
- Slack and Telegram store data outside the EU: never include PII, user IDs,
  response bodies, or Axiom chart payloads in notifications. `sandbox` never
  creates or wakes the `Peal · Axiom alert` Claude Code routine.

## Defense-in-depth scrubbing (`CollectorConfig.ts`)

Every signal passes through the OpenTelemetry collector
(`packages/peal-server/src/Docker/CollectorConfig.ts`) before export:

1. **`attributes/client_address`**: deletes all IP attributes and forwarded IP
   headers (`client.address`, `network.peer.address`, `net.peer.ip`,
   `net.sock.peer.addr`, `http.client_ip`, `http.request.header.{x-forwarded-for,x-real-ip,cf-connecting-ip,true-client-ip,forwarded,x-client-ip}`).
2. **`filter/untraced`**: drops spans whose `url.path` matches
   `untracedExactPaths` (`/api/health`, `/api/ready`),
   `untracedServiceHealthPaths` (`/healthz`, `/_emdash/api/health`), or
   `untracedPathPrefixes` (`/l/`, `/api/l/`,
   `/api/notifications/weekly-digest/unsubscribe/`).
   - Never rely on the collector filter alone: also suppress tracing and
     request logs at the application boundary (`isUntraced`, `isUntracedWebPath`)
     so probes never touch auth or Postgres.
3. **`transform/redact`**:
   - Deletes `attributes["url.query"]` and strips `?.*` and `#.*` from
     `attributes["url.full"]`.
   - Applies `collectorRedactionRules` to scrub leaked emails (`[email]`), JWTs
     (`[token]`), Peal API keys (`peal_*` -> `[key]`), Stripe/webhook secrets
     (`sk_*`, `rk_*`, `whsec_*` -> `[key]`), and `Bearer`/`Basic` auth headers
     (`[token]`).
   - Normalizes raw `url.path` / `http.route` IDs (`/w/:workspace`, `/:id`).
4. **Never record AI content**: `packages/peal-ai/src/Telemetry.ts` records only
   system, model, task kind, token counts, duration, and error tag — never
   prompts, messages, or completions.

## Smart tail sampling & Axiom $25/mo budget

Axiom Cloud runs on a **$25/mo hard spend cap** (exceeding it pauses ingest).
`tailSamplingOf` in `packages/peal-server/src/Docker/CollectorConfig.ts` keeps:

- **100%** of traces matching any of:
  - span `status_code == ERROR`
  - `http.response.status_code` in `500..599`
  - `http.response.status_code` in `401..403` (auth failures)
  - slow web/API/blog/docs traces (`>= 2000ms`)
  - slow background/runner traces (`>= 10000ms`)
  - critical publishing consumers (`domain.consumer` in `["Dispatch", "SendTarget"]`)
  - billing routes (`/api/billing/webhooks/stripe`, `/api/billing/checkout`,
    `/api/billing/portal`, `/rpc/billing`, `/api/rpc/billing`)
  - explicit `peal.critical == "true"`
- **`PEAL_TELEMETRY_TRACE_SAMPLE_PCT` (default `10`%)** of fast, healthy traces.
- **`filter/collector_internal`** keeps only the 9 allow-listed `otelcol_*`
  metrics in `collectorInternalMetrics` (dropped spans/logs/metrics, queue
  size/capacity, collector RSS) and discards all other collector internal series.
- **Budget monitors**: `ingest-budget-60pct` and `ingest-budget-80pct` in
  `packages/peal-stacks/telemetry/src/Monitors.ts` alert before the $25/mo cap
  is approached. Whenever adding a new high-volume span or metric, estimate its
  monthly ingest and series impact before merging.

## PostHog EU source-map security

Source maps are wired across four files:
`packages/peal-docker/web.Dockerfile`,
`packages/peal-web/scripts/upload-sourcemaps.sh`,
`packages/peal-stacks/app/src/RepositoryImage.ts`, and
`packages/peal-stacks/app/src/Web.ts`.

Rules that must always hold:

- Vite builds with `sourcemap: "hidden"` (no `sourceMappingURL` comment exposed
  to browsers).
- `POSTHOG_CLI_API_KEY` enters `docker build` **only** via BuildKit
  `--secret id=posthog_cli_api_key,env=POSTHOG_CLI_API_KEY` and
  `RUN --mount=type=secret,id=posthog_cli_api_key,required=false`. Never pass it
  as an `ARG`, `ENV`, or Alchemy resource input that lands in image history or
  state.
- Inside the Debian slim build stage, pass
  `SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt` (copied from the Bun image)
  so `posthog-cli` validates TLS to `https://eu.i.posthog.com`.
- `upload-sourcemaps.sh` runs `posthog-cli --host https://eu.i.posthog.com sourcemap process --directory ... --release-name peal-web --release-version "$RELEASE" --delete-after`, and the Dockerfile always finishes with
  `find packages/peal-web/dist/client -name '*.map' -delete`.
- Shipped runtime containers must have **0** `.map` files under
  `/app/packages/peal-web/dist/client` (and `GET /assets/<bundle>.js.map` must
  return `404`), while `GET /assets/<bundle>.js` ends with `//# chunkId=<uuid>`
  matching a live PostHog EU symbol set (`has_uploaded_file: true`,
  `failure_reason: null`).
- Read-only Postgres metrics scraping uses the dedicated `peal_metrics` role
  with its password passed only via `${env:POSTGRES_METRICS_PASSWORD}` in the
  collector environment, never written into config JSON.
