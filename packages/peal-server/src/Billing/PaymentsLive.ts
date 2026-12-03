import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { MemoryPayments } from "./MemoryPayments.ts";
import { stripePayments } from "./StripePayments.ts";
import { stripeSettings } from "./StripeSettings.ts";

/**
 * The payment provider as the server's settings say: Stripe's SDK with
 * `STRIPE_SECRET_KEY` (and `STRIPE_API_URL` for the payment mock), memory
 * without one, where nothing is billed, so nothing is ever reported.
 */
export const PaymentsLive = Layer.unwrap(
  Effect.map(stripeSettings, (settings) =>
    Option.match(settings, { onNone: () => MemoryPayments, onSome: stripePayments }),
  ),
).pipe(Layer.orDie);
