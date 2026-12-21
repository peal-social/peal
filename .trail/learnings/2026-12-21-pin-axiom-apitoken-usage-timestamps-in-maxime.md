---
title: Pin Axiom ApiToken usage timestamps in TelemetryStack read
author: Maxime
date: 2026-12-21
branch: t3/84f9316c
id: l-c1083bba
scope: repo
status: active
src: agent
touches:
  - packages/stacks/src/telemetry.stack.ts
  - packages/stacks/test/stacks.test.ts
---

Decided: Wrap Axiom.ApiToken.Provider in TelemetryStack via telemetryAxiomProviders/wrapAxiomApiTokenProvider so read() preserves persisted apiLastUsed and ingestLastUsed values from input.output. Why: @alchemy.run/axiom 2.0.0-beta.88 ApiTokenProvider.read returns GET /v2/tokens/{id} verbatim (only restoring token), while alchemy/Drift deep-compares the entire read result against persisted state. Because PealServer continuously ingests OTLP telemetry using OtelIngestToken, Axiom advances ingestLastUsed continuously, causing perpetual false-positive '[OtelIngestToken] update' drift (issue #1080) even immediately after a --detect-drift deploy. Drop this wrapper once upstream @alchemy.run/axiom preserves apiLastUsed/ingestLastUsed on read (same pattern as Cloudflare DNS.Dnssec #3182).
