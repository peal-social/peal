# Instrumentation & Monitored Signals

Metric/label emitters are contract-tested against Axiom monitors and dashboards by `packages/peal-server/test/MonitoredSignals.test.ts` and `packages/peal-server/test/ServerInvariants.test.ts`.

## Cardinality & privacy rules

- Never attach unbounded identifiers (`workspaceId`, `userId`, `postId`, `accountId`, handles, raw URLs, query strings, error messages, emails, prompts) to metrics, spans, or log annotations.
- Never use dynamic/computed keys in `Effect.annotateLogs` (every unique key creates a permanent Axiom dataset field).
- Route platform/HTTP labels through `boundPlatform`, `boundHttpMethod`, `normalizeHttpRoute`, and `normalizeWebRoute`.
- Strip `traceparent`/`tracestate` on outbound requests to third-party APIs (social platforms, Stripe, PostHog, AI providers).
- Tag business-critical spans with `peal.critical = "true"`.

## Monitored metrics catalogue (verified in `packages/peal-stacks/telemetry/src/Monitors.ts`)

- **HTTP RED (`peal-api`, `peal-web`, `peal-blog`, `peal-docs`):** `peal.http.requests`, `http.server.request.duration` (labels: `peal.surface`, `http.response.status_code`, `http.request.method`, `http.route`).
- **Client errors & product analytics (`packages/peal-server/src/ClientErrors.ts`, `packages/peal-server/src/ProductAnalytics/PostHogProductAnalytics.ts`):** `peal.client_errors`, `peal.client_errors.dropped`, `peal.product_analytics.events`.
- **Domain & webhooks (`packages/peal-server/src/DomainMetrics.ts`, `@alchemy.run/domain`):** `domain.lag`, `domain.runs`, `peal.webhooks.deliveries`, `peal.webhooks.delivery.duration`, `peal.publishing.outcomes`, `peal.platform.http.requests`.
- **Crons & runtime (`packages/peal-server/src/Jobs.ts`, `packages/peal-server/src/RuntimeMetrics.ts`):** `peal.cron.runs`, `peal.cron.last_success`, `peal.cron.duration`, `peal.process.starts`, `peal.runtime.heap.used_ratio`.
- **AI (`packages/peal-ai/src/Telemetry.ts`):** `gen_ai.client.token.usage`.
- **Backups (`packages/peal-server/src/Docker/Backups.ts`):** `peal_backup_last_success_timestamp`, `peal_backup_last_failure_timestamp`.
- **Host & containers (`packages/peal-stacks/servers/src/Host/DiskHealth.ts`, `packages/peal-stacks/servers/src/Host/ContainerHealth.ts`):** `peal_host_raid_degraded`, `peal_host_disks_failing`, `peal_service_running`, `peal_container_oom_killed`.
- **Collector & Postgres (`packages/peal-server/src/Docker/CollectorConfig.ts`):** `system.filesystem.usage`, `system.memory.usage`, `postgresql.backends`, `postgresql.connection.max`, `postgresql.deadlocks`, `otelcol_exporter_send_failed_spans`, `otelcol_exporter_send_failed_log_records`, `otelcol_exporter_send_failed_metric_points`, `otelcol_processor_refused_spans`, `otelcol_process_memory_rss`.
