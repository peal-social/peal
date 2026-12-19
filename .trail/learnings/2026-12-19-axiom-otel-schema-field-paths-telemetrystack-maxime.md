---
title: "Axiom OTel schema field paths, TelemetryStack wiring, and redaction"
author: Maxime
date: 2026-12-19
branch: fix/v2-telemetry-wiring
id: l-d6f1002c
scope: repo
status: active
replaces: l-0b0ff765
src: agent
touches:
  - packages/stacks/src/telemetry.stack.ts
  - packages/stacks/src/app.stack.ts
  - packages/server/src/telemetry/Observability.ts
  - packages/server/src/config/ServerConfig.ts
---

Live Axiom queries against otel:traces:v1 and otel:logs:v1 (peal-production-*, EU Frankfurt cloud.eu-central-1.aws) plus V2 telemetry wiring established four rules:

1. In Axiom otel:traces:v1, span status is the uppercase string column ['status.code'] == "ERROR" (not integer 2 or "STATUS_CODE_ERROR"/"Error"). Comparing ['status.code'] to an integer returns APL HTTP 400 type error.
2. Axiom moves non-semconv span attributes into the ['attributes.custom'] map. Alchemy Domain emits domain.policy, domain.saga, domain.projection, and domain.view only on traces (never domain.consumer, which is metrics-only), so trace monitors must match ['attributes.custom']['domain.policy'] etc. (not ['attributes.domain.policy']).
3. In Axiom otel:logs:v1, Effect's OTLP logger sends severityNumber 17 (Error) and 21 (Fatal) with mixed-case severityText (Info/Error/Fatal). Axiom stores them as severity_number and severity_text (severityText returns invalid field). Monitor queries should filter ['severity_number'] >= 17.
4. PealServer runs with NODE_ENV=production in every stage in app.stack.ts, so AppStack must always pass explicit per-stage AXIOM_{TRACES,LOGS,METRICS}_DATASET (preferring PealTelemetry state references OtelIngestToken, TracesDataset, LogsDataset, MetricsDataset, otherwise requiring AXIOM_API_TOKEN + AXIOM_OTLP_ENDPOINT deploy env) and reject peal-prod-* datasets outside stage prod. Effect OTLP still records exceptions as span events (exception.message/exception.stacktrace), scrubbed fail-closed by makeRedactingOtlpHttpClient in Observability.ts.
