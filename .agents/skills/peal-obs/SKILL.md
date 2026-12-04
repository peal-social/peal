---
name: peal-obs
description: >-
  Enforce Peal's observability, telemetry, privacy, alerting, cost-control,
  source-map, and live verification rules across the repository. Use whenever
  adding or modifying HTTP routes, health checks, cron jobs, domain consumers,
  platform/AI/media/billing/webhook calls, OTel collectors, Axiom monitors or
  dashboards, PostHog EU error tracking or source maps, Gatus/canary probes,
  local telemetry, or when deploying and verifying sandbox/production telemetry.
---

# Peal Observability (`peal-obs`)

Every observability change in Peal obeys **eight non-negotiable invariants**.
Read the matching reference before editing instrumentation, collector pipelines,
monitors, dashboards, source maps, or deploying to `sandbox` / `production`.

## Non-negotiable invariants

1. **EU data residency & retention caps.** All Axiom datasets live in
   `https://eu-central-1.aws.edge.axiom.co` (Frankfurt) and never exceed
   `packages/peal-contract/src/data-processing.ts` retention (`traces`: 14d,
   `logs`: 30d, `metrics`: 30d). PostHog error tracking & source maps target EU
   only (`https://eu.i.posthog.com`). Never send PII, response bodies, or charts
   to Slack or Telegram (non-EU).
2. **Dark paths stay completely dark.** Probes (`/api/health`, `/api/ready`,
   `/healthz`, `/_emdash/api/health`), visitor short-link redirects (`/l/*`,
   `/api/l/*`), and capability/unsubscribe links
   (`/api/notifications/weekly-digest/unsubscribe/*`) must emit **zero** spans,
   request logs, and HTTP RED metrics, and must never trigger auth/DB writes.
   Enforce both at the app (`isUntraced` / `isUntracedWebPath`) and in the
   collector (`filter/untraced`).
3. **Zero PII, query strings, or secrets in telemetry.** Never emit client IPs,
   `url.query`, raw `?query` in `url.full`, emails, JWTs, API keys, OAuth
   codes, prompts, or completions in spans, logs, or metric labels. Strip W3C
   `traceparent` / `tracestate` on all outbound calls to third-party platforms,
   webhooks, Stripe, PostHog, and AI providers.
4. **Strictly bounded cardinality.** Every metric label and log annotation key
   must come from a small, bounded set. Normalize paths with
   `normalizeHttpRoute` (`packages/peal-server/src/Route.ts`) or
   `normalizeWebRoute` (`packages/peal-web/src/instrumentation.ts`), slice HTTP
   traffic by `peal.surface`, platforms by `boundPlatform`, and AI tasks by
   `AiTaskKind`. Never annotate logs with dynamic field names (every key becomes
   an Axiom dataset field).
5. **Respect the Axiom $25/mo cap.** Keep collector smart `tail_sampling`
   (`PEAL_TELEMETRY_TRACE_SAMPLE_PCT`, default `10`% healthy; `100`% errors,
   5xx, 401–403, slow, `Dispatch`/`SendTarget`, billing routes, and
   `peal.critical="true"`). Keep `otelcol_*` internal metrics allow-listed via
   `collectorInternalMetrics`.
6. **Every monitored signal is contract-tested.** Any metric, label, cron name,
   service name, or log body read by
   `packages/peal-stacks/telemetry/src/Monitors.ts` must be pinned in
   `packages/peal-server/test/MonitoredSignals.test.ts`. Rename emitter,
   monitor, dashboard, and contract test together in the same PR.
7. **Zero `.map` files in shipped client containers; secrets only via BuildKit
   mounts.** `peal-web` builds hidden source maps, injects chunk IDs and uploads
   them to PostHog EU during `docker build` using `--mount=type=secret`, and
   deletes all `dist/client/**/*.map` before the runtime stage. Never bake
   `POSTHOG_CLI_API_KEY` into build args, layers, or Alchemy state.
8. **Verify live after every deploy; sandbox before production.** Unit tests
   alone never prove live telemetry works. Always deploy in stack order
   (`telemetry` -> `servers` -> `app` -> `uptime`), `plan` before `deploy`,
   verify live on `sandbox` first, then deploy and verify live on `production`.

## Checklist by change type

### Adding or changing an HTTP route or health probe

- Keep health probes on dedicated dark endpoints (`/api/health`, `/api/ready`,
  `/healthz`, `/_emdash/api/health`) that never hit auth or Postgres writes.
- If the route carries a visitor identity or capability token (redirects,
  unsubscribe, magic links), add it to `untracedExactPaths` /
  `untracedPathPrefixes` in `packages/peal-server/src/Telemetry.ts` (and
  `isUntracedWebPath` in `packages/peal-web/src/instrumentation.ts` if served by
  web). Apply `HttpMiddleware.TracerDisabledWhen` at the outer HTTP server
  boundary (never inside `fetch` after the server span is already open) and
  mirror it in collector `filter/untraced`.
- Verify `normalizeHttpRoute` and `surfaceOfPath` in
  `packages/peal-server/src/Route.ts` collapse every dynamic segment (`:id`,
  `:workspace`, `:code`, `:token`) so cardinality stays bounded.
- Preserve W3C `traceparent` propagation between internal services (`peal-web`
  -> `peal-api` -> `peal-runner`) and strip trace headers on all third-party
  outbound calls.

### Adding or changing a cron job

- Register cluster crons in `packages/peal-server/src/Jobs.ts` (or call
  `recordCronRun` in standalone crons like
  `packages/peal-server/src/Media/OrphanSweepCron.ts`) so `peal.cron.runs`,
  `peal.cron.duration`, and `peal.cron.last_success` stay populated and
  startup-seeded.
- If the cron runs daily (not hourly/sub-hourly), add its name to `dailyCrons`
  in `packages/peal-stacks/telemetry/src/Monitors.ts` and verify
  `packages/peal-server/test/MonitoredSignals.test.ts` passes.

### Adding a domain consumer, platform call, AI task, or background flow

- Propagate `CurrentPlatform` around outbound social platform calls so
  `PlatformHttp` records bounded `peal.platform.http.*` metrics.
- Propagate `CurrentAiTask` (`AiTaskKind`) around language-model / illustrator
  calls in `packages/peal-ai/src/Telemetry.ts`; never log or annotate prompts,
  messages, or completions.
- Tag business-critical trace spans that must survive tail sampling at 100% with
  `peal.critical = "true"`.
- Keep all metrics low-cardinality; see
  [references/instrumentation.md](references/instrumentation.md).

### Changing `peal-web`, `peal-blog`, or `peal-docs`

- Emit `peal.http.requests` and `http.server.request.duration` with bounded
  `http.request.method`, `http.route`, `http.response.status_code`, and
  `peal.surface`, and keep `OTEL_SERVICE_VERSION` set to the deploy SHA.
- In `peal-web`, preserve `trace_id` correlation on `ClientErrorReport`,
  `$geoip_disable: true` on PostHog, hidden Vite source maps, and BuildKit
  secret upload (`packages/peal-docker/web.Dockerfile`,
  `packages/peal-web/scripts/upload-sourcemaps.sh`,
  `packages/peal-stacks/app/src/Web.ts`).

### Changing Axiom monitors, dashboards, or collector config

- Read
  [references/monitors-and-dashboards.md](references/monitors-and-dashboards.md)
  and [references/privacy-and-cost.md](references/privacy-and-cost.md).
- Never use brittle `offset -2h` / `offset -26h` or `failure - success`
  subtraction in MPL monitors (both go blind after restarts or on first
  failure). Use startup-seeded counters or timestamp existence checks instead.
- Every monitor description must include **severity**, **summary**, **one
  concrete owner action**, and an **exact starting APL/MPL query** for Slack,
  Telegram, and the `Peal · Axiom alert` Claude Code routine.
- Update `packages/peal-server/test/MonitoredSignals.test.ts` and
  `packages/peal-stacks/telemetry/test/Telemetry.test.ts` in the same PR.
- Any new observability environment variable must be documented in English and
  French in `packages/peal-docs/` and, if read by runners, added to
  `packages/peal-server/src/Docker/RunnerSettings.ts`.

### Auditing, deploying, or verifying live telemetry

- Follow
  [references/live-verification-and-deploy.md](references/live-verification-and-deploy.md):
  1. Audit live Axiom data before changing sampling or alert thresholds.
  2. Deploy stacks in order (`telemetry` -> `servers` -> `app` -> `uptime`),
     always running `plan` before `deploy` and validating `sandbox` live before
     touching `production`.
  3. After deploy, verify live:
     - `sh scripts/production.sh smoke` (or `sandbox.sh smoke`)
     - Swarm replicas, `peal-container-health.timer`, and 0 collector errors
     - Axiom EU traces, logs, `answered` fields, deploy annotation, 0 untraced
       or query-string leaks, and MPL metric series
     - PostHog EU symbol set (`has_uploaded_file: true`, `failure_reason: null`),
       live JS `//# chunkId=`, and `404` / 0 `.map` files in `dist/client`
     - `https://status.peal.social/` Gatus checks & `peal-uptime-canary`

## References

- [references/instrumentation.md](references/instrumentation.md) — Metric
  catalogue, bounded label sets, route normalization, W3C trace propagation,
  GenAI & runtime metrics, and web/blog/docs OTLP setup.
- [references/privacy-and-cost.md](references/privacy-and-cost.md) — EU
  residency, retention caps, `isUntraced`, redaction rules, collector tail
  sampling, Axiom $25/mo budget guardrails, and PostHog EU source-map security.
- [references/monitors-and-dashboards.md](references/monitors-and-dashboards.md)
  — All 32 monitors, 8 dashboards, restart-safe alert patterns, runbook format,
  `MonitoredSignals.test.ts` coupling, and external canary dead-man's-switch.
- [references/live-verification-and-deploy.md](references/live-verification-and-deploy.md)
  — Stack deploy order, Varlock/Axiom token rules, exact APL & MPL endpoints,
  live verification commands, and opt-in local `otel-lgtm` stack.
