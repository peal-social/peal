---
title: Period Return and Forgiveness must avoid symbolic Int multiplication and opaque Real subtraction in Prove
author: Maxime
date: 2026-12-11
branch: t3/461e4830
id: l-f6afdd0f
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/billing/src/Period/Report.ts
  - packages/peal-domain/billing/src/Period/Return.decision.ts
  - packages/peal-domain/billing/src/Period/Forgiveness.decision.ts
  - packages/peal-domain/billing/src/Customer/Entitlements.ts
---

## Decided

- In `Return.decision.ts` and `Forgiveness.decision.ts`, compute `billedAfter` via `countAfterReturn` (`Math.max(0, count.billed - units)` when `bills && isBilled(meter)`) instead of recomputing `Math.max(0, usedAfter - payingIncluded)`.
- In `Forgiveness.decision.ts`, obtain the forgiveness allowance via `includedFor(card, customer, month, meter)` calling `entitlementOf(customer)` directly so Prove abstracts it as one opaque value, which is valid in `>` comparisons (`count.forgiven + units > free`).

## Tried and ruled out

- Making `payingIncludedOf` opaque via `entitlementOf(customer)` and subtracting it inside `billableOf`: Prove observes opaque numbers as `Real` and forbids `-` on `Real`, causing `countAfter` to become opaque and fail `...countAfter(...)` spread.
- Evaluating `monthlyPeakOf` + `effectiveIncluded` (`terms.included * clampedPeak`) symbolically inside `Return` / `Forgiveness`: introduces symbolic `Int * Int` (nonlinear Z3 `QF_NIA`), `CalendarMonth` regex equality, and `places.length` branching, timing out past the 150s CI budget.

## In the code

- `packages/peal-domain/billing/src/Period/Report.ts` (`countAfterReturn`)
- `packages/peal-domain/billing/src/Customer/Entitlements.ts` (`includedFor`, `payingIncludedOf`)
- `packages/peal-domain/billing/src/Period/Return.decision.ts`
- `packages/peal-domain/billing/src/Period/Forgiveness.decision.ts`
