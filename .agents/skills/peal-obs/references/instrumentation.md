# Instrumentation & Metric Catalogue

Every service exports OTLP/HTTP to the stage collector
(`http://otel-collector:4318`) with `service.name`, `service.version` (deploy
commit SHA), and `deployment.environment.name` (added by the collector).

## Services & entry points

| `service.name`   | Instrumentation entry point                                                                                                         | Signals                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `peal-api`       | `packages/peal-server/src/Docker/PealApi.ts`, `Answers.ts`, `HttpMetrics.ts`, `RuntimeMetrics.ts`                                   | Traces, logs, HTTP RED + runtime + client error + analytics metrics                                 |
| `peal-runner`    | `packages/peal-server/src/Telemetry.ts` (`RunnerTelemetry` + `RunnerExporters`), `Jobs.ts`, `DomainMetrics.ts`, `RuntimeMetrics.ts` | Traces, logs, domain + cron + platform + media + billing + webhook + mail + AI + runtime metrics    |
| `peal-web`       | `packages/peal-web/src/instrumentation.ts`, `measurement/exceptions.ts`                                                             | Traces, error logs, HTTP RED metrics, PostHog EU errors + hidden source maps                        |
| `peal-blog`      | `packages/peal-blog/src/telemetry.ts`                                                                                               | Error logs, HTTP RED metrics                                                                        |
| `peal-docs`      | `packages/peal-docker/config/docs/serve.ts`                                                                                         | Error logs, HTTP RED metrics (server mode)                                                          |
| `otel-collector` | `packages/peal-server/src/Docker/CollectorConfig.ts`, `packages/peal-stacks/app/src/Collector.ts`                                   | Host metrics (`/hostfs`), Postgres receiver (`peal_metrics`), filtered `otelcol_*` internal metrics |
| Host timers      | `packages/peal-stacks/servers/src/Host/DiskHealth.ts`, `ContainerHealth.ts`                                                         | OTLP gauges posted to `http://127.0.0.1:4318/v1/metrics`                                            |
| Backups          | `packages/peal-server/src/Docker/Backups.ts`                                                                                        | OTLP gauges posted to `http://otel-collector:4318/v1/metrics`                                       |

## HTTP RED metrics & route normalization

All HTTP services emit the same two metrics with identical bounded attributes:

- `peal.http.requests` (incremental counter)
- `http.server.request.duration` (histogram in seconds; buckets
  `[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]`)

Required bounded attributes:

- `http.request.method`: `GET | POST | PUT | PATCH | DELETE | HEAD | OPTIONS | OTHER` (`boundHttpMethod`)
- `http.route`: normalized via `normalizeHttpRoute` (`packages/peal-server/src/Route.ts`)
  or `normalizeWebRoute` (`packages/peal-web/src/instrumentation.ts`) — strips
  `?query` and `#fragment`, replaces workspace IDs after `/w/` with `:workspace`,
  replaces UUIDs, prefixed IDs (`ws_*`, `post_*`, `acc_*`, etc.), numeric IDs
  (`>= 4` digits), hex IDs (`>= 16` chars), and opaque tokens with `:id`, and
  collapses `/api/l/*` -> `/api/l/:code`, `/l/*` -> `/l/:code`, and unsubscribe
  links -> `/api/notifications/weekly-digest/unsubscribe/:token`.
- `http.response.status_code`: integer status as string
- `peal.surface`: `public_api | domain | mcp | auth | internal` (`surfaceOfPath`
  in `packages/peal-server/src/Route.ts`)

`peal-api` structured `answered` logs (`packages/peal-server/src/Docker/Answers.ts`)
must carry `http.method`, `http.route`, `http.status`, `peal.surface`,
`duration_ms`, and `trace_id`, and skip all `isUntraced` paths.

## Trace context propagation

- **Inbound & internal**: `peal-web` creates or continues a W3C `traceparent`
  (`createWebSpanContext` in `packages/peal-web/src/instrumentation.ts`) and
  forwards it to `peal-api`, which propagates it to `peal-runner` so a single
  `trace_id` connects browser -> web -> API -> cluster runner -> SQL.
- **Browser error correlation**: `peal-web` attaches the active `trace_id` to
  `POST /api/client-errors` (`packages/peal-server/src/ClientErrors.ts`).
- **Outbound third-party calls**: Always disable tracing / strip `traceparent`
  and `tracestate` on outbound calls to social platforms, customer webhooks,
  Stripe, PostHog, and AI providers so internal trace IDs never leak outside
  Peal.
- **Runner orphan spans & root logs**: Keep `RunnerExporters`
  (`exportOrphanSpans` + `exportingRootLines` in
  `packages/peal-server/src/Telemetry.ts`) provided on runners so cluster
  gateway spans and root startup/sharding logs export while suppressing
  per-request `"Sent HTTP response"` log duplicates.

## Domain, platform, cron, AI & runtime metrics

| Domain / layer     | File                                                                                                               | Metrics                                                                                                                                                                                                                                                                                                                                               | Bounded labels                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Publishing         | `packages/peal-server/src/DomainMetrics.ts`                                                                        | `peal.publishing.outcomes`, `peal.publishing.retries`                                                                                                                                                                                                                                                                                                 | `platform` (`boundPlatform`), `outcome`, `kind` (`resume \| token_renew`)                                                     |
| Platform HTTP      | `packages/peal-server/src/DomainMetrics.ts`                                                                        | `peal.platform.http.requests`, `peal.platform.http.duration`                                                                                                                                                                                                                                                                                          | `platform` (via `CurrentPlatform`), `status_class`, `outcome`                                                                 |
| Media              | `packages/peal-server/src/DomainMetrics.ts`                                                                        | `peal.media.probe.outcomes`, `peal.media.probe.duration`, `peal.media.s3.outcomes`, `peal.media.s3.duration`                                                                                                                                                                                                                                          | `engine` (`sharp \| ffprobe \| pdf`), `op` (`open \| inspect \| remove \| abort \| empty \| read`), `outcome`                 |
| Billing            | `packages/peal-server/src/DomainMetrics.ts`                                                                        | `peal.billing.webhooks`, `peal.billing.webhook.duration`, `peal.billing.metering`                                                                                                                                                                                                                                                                     | `kind`, `outcome`                                                                                                             |
| Webhooks & Mail    | `packages/peal-server/src/DomainMetrics.ts`                                                                        | `peal.webhooks.deliveries`, `peal.webhooks.delivery.duration`, `peal.mail.sends`                                                                                                                                                                                                                                                                      | `outcome`, `transport` (`resend \| smtp`)                                                                                     |
| Client & Analytics | `packages/peal-server/src/ClientErrors.ts`, `packages/peal-server/src/ProductAnalytics/PostHogProductAnalytics.ts` | `peal.client_errors`, `peal.client_errors.dropped`, `peal.product_analytics.events`                                                                                                                                                                                                                                                                   | bounded error/event outcome labels                                                                                            |
| Crons              | `packages/peal-server/src/Jobs.ts`, `packages/peal-server/src/Media/OrphanSweepCron.ts`                            | `peal.cron.runs`, `peal.cron.duration`, `peal.cron.last_success`                                                                                                                                                                                                                                                                                      | `cron` (job name), `outcome` (`ok \| failed`)                                                                                 |
| GenAI              | `packages/peal-ai/src/Telemetry.ts`                                                                                | `gen_ai.client.operation.duration`, `gen_ai.client.token.usage`, `peal.ai.errors`                                                                                                                                                                                                                                                                     | `gen_ai.system`, `gen_ai.request.model`, `peal.ai.task` (`AiTaskKind`), `gen_ai.token.type` (`input \| output`), `error.type` |
| Node runtime       | `packages/peal-server/src/RuntimeMetrics.ts`                                                                       | `peal.process.starts`, `peal.process.uptime`, `peal.runtime.eventloop.lag`, `peal.runtime.heap.used_ratio`, `peal.runtime.heap.used_bytes`, `peal.runtime.gc.duration`                                                                                                                                                                                | none (sliced by `service.name`)                                                                                               |
| Host & Docker      | `packages/peal-stacks/servers/src/Host/DiskHealth.ts`, `ContainerHealth.ts`, `CollectorConfig.ts`                  | `system.filesystem.usage`, `system.memory.usage`, `peal_host_raid_degraded`, `peal_host_disks_failing`, `peal_service_running`, `peal_container_oom_killed`                                                                                                                                                                                           | `service` (Swarm service name)                                                                                                |
| Collector internal | `packages/peal-server/src/Docker/CollectorConfig.ts`                                                               | `otelcol_exporter_send_failed_spans`, `otelcol_exporter_send_failed_log_records`, `otelcol_exporter_send_failed_metric_points`, `otelcol_processor_refused_spans`, `otelcol_processor_refused_log_records`, `otelcol_processor_refused_metric_points`, `otelcol_exporter_queue_size`, `otelcol_exporter_queue_capacity`, `otelcol_process_memory_rss` | none                                                                                                                          |
| Postgres & Backups | `packages/peal-server/src/Docker/CollectorConfig.ts`, `Backups.ts`                                                 | `postgresql.backends`, `postgresql.connection.max`, `postgresql.deadlocks`, `peal_backup_last_success_timestamp`, `peal_backup_last_failure_timestamp`                                                                                                                                                                                                | Postgres DB / none                                                                                                            |
| Domain engine      | `@alchemy.run/domain`                                                                                              | `domain.lag`, `domain.runs`, `domain.events`, `domain.commands`                                                                                                                                                                                                                                                                                       | consumer/model names                                                                                                          |

## Cardinality rules

- **Never** put `workspaceId`, `userId`, `postId`, `accountId`, account handles,
  raw URLs, query parameters, error messages, or email addresses in metric
  labels or log annotation keys.
- **Always** route new platform strings through `boundPlatform` (unknown values
  collapse to `"other"`), HTTP methods through `boundHttpMethod`, and HTTP paths
  through `normalizeHttpRoute` / `normalizeWebRoute`.
- Keep `packages/peal-server/src/Docker/Memory.ts` aligned with
  `RuntimeMetricsLive` `heapLimitMiB` so `peal.runtime.heap.used_ratio` reflects
  each container's real budget.
