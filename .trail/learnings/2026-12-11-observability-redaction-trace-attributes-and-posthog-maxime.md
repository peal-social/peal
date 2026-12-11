---
title: "Observability redaction, trace attributes, and PostHog group analytics"
author: Maxime
date: 2026-12-11
branch: t3/1dbdd4a7
id: l-0b0ff765
scope: repo
status: active
src: agent
touches:
  - packages/peal-server/src/Docker/CollectorConfig.ts
  - packages/peal-stacks/stages/telemetry/src/Dashboards.ts
  - packages/peal-stacks/stages/telemetry/src/Monitors.ts
  - packages/peal-server/src/ProductAnalytics/PostHogProductAnalytics.ts
---

Live Axiom and PostHog checks established three non-obvious telemetry rules:

1. Effect OTel records exceptions as span events (`events[]` with `name: "exception"`), not top-level span attributes — `transform/redact` in `CollectorConfig.ts` must scrub `exception.message` and `exception.stacktrace` in `context: "spanevent"` as well as `context: "span"`.
2. Alchemy Domain emits `domain.consumer` only on metrics (`domain.lag`, `domain.runs`), never on traces — Axiom trace queries and OTel collector `tail_sampling` policies must match `domain.policy`, `domain.saga`, `domain.projection`, or `domain.view` instead of `domain.consumer`.
3. Never set `$process_person_profile: false` on PostHog events carrying `$groups` or on `$groupidentify` in `PostHogProductAnalytics.ts` — PostHog drops `$groupidentify` and skips `$groups` linkage in personless mode.
