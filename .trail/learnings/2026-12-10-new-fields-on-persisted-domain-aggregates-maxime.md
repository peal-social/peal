---
title: New fields on persisted domain aggregates must use Schema.optionalKey
author: Maxime
date: 2026-12-10
branch: feat/staff-limit-overrides
id: l-b8268260
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/billing/src/Billing.model.ts
  - packages/peal-domain/billing/src/Customer/Customer.aggregate.ts
  - packages/peal-domain/billing/src/Customer/CustomerState.ts
  - packages/peal-domain/billing/src/Customer/Entitlements.ts
  - packages/peal-domain/billing/src/Customer/Oversight.view.ts
  - packages/peal-domain/billing/src/Customer/Peaks.ts
  - packages/peal-domain/billing/src/Limits/Limits.query.ts
  - packages/peal-domain/billing/src/Limits/LimitsOf.ts
  - packages/peal-domain/billing/src/Meter.ts
  - packages/peal-domain/billing/src/Period/Bound.ts
---

## Decided

- Add new fields to persisted `@alchemy.run/domain` aggregate state schemas with `Schema.optionalKey(...)` rather than required keys, and bump `version` on `Domain.View` when adding required view fields.
- In `@alchemy.run/domain`, `Kernel.ts` decodes existing persisted aggregate `meta.state` JSON directly through `codecs.state.decode(json ?? codecs.initial)`. A required key added to an already-deployed aggregate fails decoding for every existing instance in production.

## Tried and ruled out

- Adding a required `Schema.Boolean` to `CustomerState`: existing production `Customer` snapshots omit the field and would fail schema decode on load.

## In the code

- `packages/peal-domain/billing/src/Customer/CustomerState.ts` (`limitOverride: Schema.optionalKey(Schema.Boolean)`)
- `packages/peal-domain/billing/src/Customer/Oversight.view.ts` (`version: 1` for view rebuild)
- `.repos/vendor/alchemy/packages/domain/src/Kernel.ts` (`decodeState`)
