import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Session } from "peal-domain-shared/Session.middleware";
import { CurrentTerms } from "./CurrentTerms.context.ts";
import { Pricing } from "./Pricing.middleware.ts";
import { Terms } from "./RateCard.ts";

/**
 * Whether this server bills, and at which rates: `Unmetered` on a server
 * without a payment provider (a self-hoster's), where nothing is counted
 * or limited; `Metered` with the rate card it decides with otherwise
 * (each meter's included units, price and default spend cap, the free
 * social accounts, storage, the legacy plans' limits). Anyone signed in
 * reads it: the figures are public.
 */
export class Prices extends Domain.Query(
  "Prices",
  {
    input: {},
    success: Terms,
    middleware: [Session, Pricing],
  },
  {
    description:
      "Whether this server bills (`Unmetered` or `Metered`) and, when it does, the rate card it decides with: each meter's included units, price and default spend cap, the free social accounts, storage and the legacy plans' limits.",
  },
) {}

export const PricesLive = Prices.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      return yield* CurrentTerms;
    }),
  ),
);
