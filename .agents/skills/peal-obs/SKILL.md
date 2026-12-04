---
name: peal-obs
description: Enforce Peal's observability, telemetry, privacy, alerting, cost-control, source-map, and live verification rules across the repository. Use whenever adding or modifying HTTP routes, health checks, cron jobs, domain consumers, platform/AI/media/billing/webhook calls, OTel collectors, Axiom monitors or dashboards, PostHog EU error tracking or source maps, Gatus/canary probes, local telemetry, or when deploying and verifying sandbox/production telemetry.
---

# Peal Observability

Most contract, privacy, redaction, untraced-path, dashboard/monitor signal, and PostHog EU source-map rules are enforced mechanically by `packages/peal-server/test/{MonitoredSignals,ServerInvariants,PrivacyRedaction,TelemetryExport,CollectorConfig,RunnerLogs}.test.ts`, `packages/peal-stacks/telemetry/test/Telemetry.test.ts`, and `packages/peal-docker/test/dockerfiles.test.ts`.

Use these two concise references for what tests cannot check:

- [references/instrumentation.md](references/instrumentation.md) — monitored signal catalogue, cardinality & critical-span rules.
- [references/live-verification-and-deploy.md](references/live-verification-and-deploy.md) — deploy order, EU Axiom APL/MPL verification, and cost/privacy judgment.

## Non-negotiable operational rules

- **Deploy order:** `telemetry` -> `servers` -> `app` -> `uptime`. Always `plan` before `deploy`, and verify on `sandbox` before `production`.
- **Token rotation:** Rotating Axiom `ingestToken` in `peal-stacks/telemetry` requires redeploying `peal-stacks/app`.
- **Varlock on uptime:** Always plan/deploy `peal-stacks/uptime` through Varlock (`.env.peal`) so optional alerting env vars are never silently dropped.
- **Budget & residency:** Keep EU-only residency (Axiom EU Central 1, PostHog EU) and estimate monthly ingest/series impact against the $25/mo Axiom cap before adding high-volume spans or metrics. Never add a new error-tracking sub-processor without owner approval and EN/FR legal updates.
- **No PII to non-EU notifiers:** Slack and Telegram alerts carry monitor metadata only — never user IDs, emails, response bodies, or charts.
- **Critical spans:** Tag business-critical spans (publishing send, billing webhook, erasure) with `peal.critical = "true"` so collector tail-sampling preserves them.
