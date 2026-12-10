---
title: Billing proof helpers must call entitlementOf directly so Prove treats them as opaque
author: Maxime
date: 2026-12-10
branch: feat/staff-limit-overrides
id: l-3784e851
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/billing/src/Customer/Entitlements.ts
  - packages/peal-domain/billing/test/Entitlements.test.ts
  - packages/peal-domain/billing/test/Period.return.prove.test.ts
---

## Decided

- Any helper in `packages/peal-domain/billing/src/Customer/Entitlements.ts` called from `Period` decisions (`Claim`, `Return`, `Forgiveness`) must call `entitlementOf(customer)` directly instead of wrapping `billsUsage(customer)` with extra boolean/meter branches, and cover its behavior in `packages/peal-domain/billing/test/Entitlements.test.ts`.
- Calling `entitlementOf(customer)` directly makes `@alchemy.run/domain/Prove` abstract the entire helper as one uninterpreted boolean (because `entitlementOf` iterates `Object.entries(customer.subscriptions)`).

## Tried and ruled out

- Defining `billsMeter` as `billsUsage(customer) && (customer.limitOverride !== true || isExternalPartnerMeter(meter))`: Prove abstracted `billsUsage` alone and symbolically branched across `limitOverride` and `meter`, tripling `Period.return.prove.test.ts` from 75s to 241s and exceeding the 150s CI shard budget.

## In the code

- `packages/peal-domain/billing/src/Customer/Entitlements.ts` (`billsMeter`)
- `packages/peal-domain/billing/test/Entitlements.test.ts`
- `packages/peal-domain/billing/test/Period.return.prove.test.ts`
