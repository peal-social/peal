import { Effect, Layer, Option, Stream } from "effect";
import { CalendarDay } from "peal-domain-billing/Customer/CalendarDay";
import { AssistantUI, BillingUI } from "#api/domain-ui.ts";
import { CurrentCalendarDayQuery } from "#app-context.ts";

/**
 * Lightweight unmetered billing and assistant-quota query layer for tests of
 * pages that embed `AssistantQuotaIndicator` or `AiQuotaExhaustedDialog`.
 */
export const unmeteredBillingLayer = Layer.mergeAll(
  BillingUI.Prices.toLayer(Effect.succeed(() => Effect.succeed({ _tag: "Unmetered" as const }))),
  BillingUI.Billed.toLayer(Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() }))),
  BillingUI.Standing.toLayer(
    Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
  ),
  BillingUI.Usage.toLayer(Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() }))),
  BillingUI.AccountDays.toLayer(
    Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
  ),
  BillingUI.SetSpendCap.toLayer(
    Effect.succeed(() => Effect.succeed({ _tag: "CommandDone" } as never)),
  ),
  AssistantUI.Providers.toLayer(
    Effect.succeed(() => Stream.make({ cursor: 1, state: Option.none() })),
  ),
  CurrentCalendarDayQuery.toLayer(
    Effect.succeed(() => Effect.succeed(CalendarDay.make("2026-12-19"))),
  ),
);
