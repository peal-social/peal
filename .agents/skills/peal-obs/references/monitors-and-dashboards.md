# Monitors, Dashboards, Contract Tests & External Canary

## Telemetry stack overview

`packages/peal-stacks/telemetry` manages per stage (`sandbox` and `production`):

- 3 EU Central 1 OTel datasets (`peal-<stage>-{traces,logs,metrics}`)
- 1 scoped ingest token (`peal-<stage>-ingest`)
- Notifiers: Slack, Telegram custom webhook, and on `production` only the
  `Peal · Axiom alert` Claude Code routine
- **32 threshold monitors** (`packages/peal-stacks/telemetry/src/Monitors.ts`)
- **8 Axiom Dashboards-as-Code** (`packages/peal-stacks/telemetry/src/Dashboards.ts`)

## The 32 monitors (grouped)

- **Availability & HTTP SLOs**: `silent`, `failing-requests`,
  `api-availability-slow-burn`, `api-latency-slo`, `error-logs`
- **Frontend & product analytics**: `client-errors-spike`,
  `client-errors-dropped`, `product-analytics-dropped`
- **Publishing, domains & webhooks**: `publishing-stalled`,
  `publishing-runs-failing`, `domain-lag-high`, `domain-runs-failing`,
  `webhooks-delivery-slo`, `webhooks-deliveries-failing`
- **Crons**: `crons-stopped`, `daily-crons-stopped`, `cron-failures`
- **Collector & Postgres**: `collector-dropping`, `postgres-down`,
  `postgres-connections-high`, `postgres-deadlocks`
- **Containers, host & backups**: `container-oom`, `service-crashloop`,
  `disk-almost-full`, `memory-low`, `raid-degraded`, `disk-failing`,
  `backup-stale`, `backups-unreported`, `backup-failed`
- **Cost guardrails**: `ingest-budget-60pct`, `ingest-budget-80pct`

## Rules for writing or modifying monitors

1. **Contract coupling is mandatory.**
   `packages/peal-server/test/MonitoredSignals.test.ts` asserts that every
   `metric("...")` in `Monitors.ts` is listed in `knownSources` and verified
   against its real emitter, every `dailyCrons` entry exists in
   `packages/peal-server/src/Jobs.ts`, and `mediaOrphanSweep` is tracked. Never
   rename a metric, label, cron, service name, or `answered` / client-error log
   body without updating `Monitors.ts`, `Dashboards.ts`, and
   `MonitoredSignals.test.ts` together.
2. **Never use restart-fragile MPL patterns.**
   - Do **not** use `offset -2h` / `offset -26h` on timestamps to detect stalled
     crons: runner restarts reset series and leave the monitor blind (`series: []`).
     Use startup-seeded `peal.cron.runs` counters (`outcome == "ok"` /
     `outcome == "failed"`) instead.
   - Do **not** subtract `failure_timestamp - success_timestamp` for
     `backup-failed`: that returns `series: []` when a backup fails before the
     first success exists. Alert directly on failure timestamp presence/recency.
3. **Structured runbook description on every monitor.** Every monitor
   description must carry:
   - Severity (`SEV1` / `SEV2` / `SEV3`)
   - Short plain-English summary of user/system impact
   - Single concrete owner action
   - Exact starting APL or MPL query so Slack, Telegram, and the
     `Peal · Axiom alert` Claude Code routine can triage immediately without
     guessing dataset or field names.
4. **Keep `Telemetry.test.ts` deterministic.**
   `packages/peal-stacks/telemetry/test/Telemetry.test.ts` and `Recording.ts`
   pin every resource, retention cap, EU check, and notifier wiring without
   calling Axiom.

## The 8 Axiom Dashboards-as-Code

Defined in `packages/peal-stacks/telemetry/src/Dashboards.ts` (alongside the
versioned MPL query pack `mplQueryPackOf`):

1. Service Overview & Golden Signals
2. HTTP API & Web Surfaces
3. Publishing & All 16 Domain Models
4. Crons & Background Sweeps
5. Postgres & Host Health
6. GenAI & Platform Calls
7. Frontend Errors & Releases
8. Telemetry Ingest, Collector & Budget

Every dashboard queries the stage's datasets cleanly (`peal-<stage>-*`) and
joins deploys visually via Axiom deploy annotations recorded by
`packages/peal-stacks/app/scripts/deploy-marker.ts`.

## External uptime & dead-man's-switch (`peal-stacks-uptime`)

- Gatus + Caddy + status page (`https://status.peal.social/`) run on the
  sandbox Hetzner host (`packages/peal-stacks/uptime`).
- Because that host is a single point of failure for Gatus,
  `packages/peal-stacks/uptime/src/CanaryWorker.ts` runs an independent
  Cloudflare Workers Cron (`peal-uptime-canary`, every 5 minutes) outside
  Hetzner that probes `https://app.peal.social/api/ready`,
  `https://status.peal.social/`, and Gatus's `/api/v1/endpoints/statuses`,
  retrying once before alerting Slack and Telegram with probe names and HTTP
  statuses only (zero PII or bodies).
- Always plan and deploy `peal-stacks-uptime` through Varlock (`.env.peal`) so
  alerting env vars are never stripped.
