---
title: "Axiom OTel schema, MPL syntax, and Postgres metrics role rules"
author: Maxime
date: 2026-12-03
branch: obs/pr7-slos-dashboards-external-probe-dev-stack
id: l-6701ff84
scope: repo
status: active
src: agent
touches:
  - packages/peal-stacks/telemetry/src/Monitors.ts
  - packages/peal-stacks/telemetry/src/Dashboards.ts
  - packages/peal-server/src/Docker/Backups.ts
  - packages/peal-server/src/Docker/CollectorConfig.ts
---

Axiom otel:traces:v1 stores custom span attributes under ['attributes.custom']['...'] and standard DB attributes under ['attributes.db.system.name']; otel:metrics:v1 rejects APL queries and requires /v1/query/_mpl. In MPL, bucket grouping syntax is 'bucket by <tag> to <window> using interpolate_cumulative_histogram(rate, 0.95)', compute takes binary tuples, and http.response.status_code on peal.http.requests is a string label matched via 'in [...]' across peal-api, peal-web, peal-blog, and peal-docs. Reconciling the read-only peal_metrics role inside Backups.ts over the local Unix socket avoids changing attachable on production's Postgres overlay network.
