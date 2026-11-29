---
title: "The API document is linted to zero findings, and Effect's OpenAPI output needs finishing to describe it fully"
author: Maxime
date: 2026-11-29
branch: worktree-peppy-sniffing-hellman
cost: { minutes: 60, tokens: 1054204 }
id: l-7b73d2fb
scope: repo
status: active
src: agent
touches:
  - packages/peal-contract/openapi-lint.yaml
  - packages/peal-contract/openapi-lint-ignore.yaml
  - packages/peal-contract/src/api.ts
  - packages/peal-sdk/scripts/spec.ts
  - packages/peal-contract/scripts/openapi-lint.ts
  - packages/peal-contract/project.json
  - package.json
  - packages/peal-contract/AGENTS.md
  - packages/peal-contract/scripts/probe.ts
  - packages/peal-contract/src/openapi-finish.ts
---

## Decided
- The OpenAPI document is held to Stripe's level by vacuum (every oas and owasp rule but those the ruleset turns off with a reason) plus a rule of Peal's that every field has a description. Every rule is an error: the document reached zero findings on 2026-11-29, so any new finding fails `bun run check`.
- The contract stays the source of truth: findings are fixed in the contract's annotations, and the generated JSON is finished by one step in the contract, which only writes what the contract already says (descriptions, the RateLimit headers the server sends, examples encoded by their schemas).
- Formats were added (date-time, date, uuid, uri, email). Only date-time and date change the SDKs' types (Go, Java, .NET, PHP, Python, Rust); uuid, uri and email stay strings. Each was recorded as an accepted break.

## Tried and ruled out
- Annotating a named schema (one with an identifier) at a field or a parameter: Effect writes a second component (`Status_1`), which the SDK generator names as a new type. Use `annotateKey` there instead.
- Putting examples in a schema's `examples` annotation: Effect drops any example that is not JSON already, silently, so one with a date or a class never reaches the document. Examples are written as the schema's type and encoded through `Schema.toCodecJson`.
- A `format` annotation on `Schema.DateTimeUtc`: lost, as Effect writes a date's JSON from the declaration's own link. A shared instant schema gives that link again with the string annotated.
- Composing an example from every field a schema has: optional fields can exclude each other through a check JSON Schema cannot express, which gave an invalid example. Only required fields are composed.

## Watch out
- Effect loses a query number's description and a named schema's key description on parameters; the document reads them back from the endpoints' schemas.
- A class's description reaches only the answers it is the body of, never its component, and several errors at one status are joined "A | B"; the document splits them back in the union's order.
- A struct's description written after its `.check(...)` is dropped: write it before.
- vacuum reports identical nodes once, so a missing description on a shared schema can show as one finding, or none.

In the code: packages/peal-contract/src/openapi-finish.ts, instant.ts, component-example.ts, *-examples.ts, openapi-lint.yaml, openapi-lint-ignore.yaml, scripts/openapi-lint.ts (vacuum 0.43.0 pinned by checksum, upgraded by hand); packages/peal-sdk/released/accepted-changes.json.
