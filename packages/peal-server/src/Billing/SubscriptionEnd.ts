import { DeleteSubscription, GetSubscription } from "@distilled.cloud/stripe/stripe";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { outcomeOf } from "./ProviderOutcome.ts";
import { ProviderUnavailable } from "./ProviderUnavailable.ts";

/** The statuses of a subscription the provider ended: it bills nothing more. */
const ended: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);

const decodeStatus = Schema.decodeUnknownOption(Schema.Struct({ status: Schema.String }));

/** The code the provider gives a subscription it no longer has. */
const gone: ReadonlySet<string> = new Set(["resource_missing"]);

/**
 * Ends a subscription at once at the provider (a DELETE, which takes no
 * idempotency key: the provider ends a subscription once), without
 * proration, its usage invoiced when asked. A refusal is taken as done
 * only when the subscription is gone (`resource_missing`) or, read again,
 * ended already: any other refusal, or a subscription that still bills,
 * fails the run with `ProviderUnavailable`, so the policy runs again and
 * the operator is told. Nothing of the provider's message is kept.
 */
export const endSubscriptionAtProvider = (
  operation: string,
  args: { readonly subscriptionId: string; readonly invoiceNow: boolean; readonly comment: string },
) =>
  DeleteSubscription({
    subscription_exposed_id: args.subscriptionId,
    invoice_now: args.invoiceNow,
    prorate: false,
    cancellation_details: { comment: args.comment },
  }).pipe(
    Effect.as({}),
    Effect.catch((error) => {
      const outcome = outcomeOf(error, gone);
      if (outcome.sort === "refused") {
        return Effect.logWarning("The payment provider had no subscription to end").pipe(
          Effect.as({}),
        );
      }
      if (outcome.sort === "unknown" && outcome.tag === "InvalidRequestError") {
        return GetSubscription({ subscription_exposed_id: args.subscriptionId }).pipe(
          Effect.option,
          Effect.flatMap((read) => {
            const status = Option.flatMap(read, decodeStatus);
            return Option.isSome(status) && ended.has(status.value.status)
              ? Effect.logWarning("The payment provider had ended the subscription already").pipe(
                  Effect.as({}),
                )
              : Effect.die(new ProviderUnavailable({ operation, outcome }));
          }),
        );
      }
      return Effect.die(new ProviderUnavailable({ operation, outcome }));
    }),
  );
