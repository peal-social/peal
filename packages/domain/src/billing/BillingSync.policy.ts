import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { BillingAccount } from "./BillingAccount.aggregate.ts";
import {
  BillingAccountClosed,
  PaymentMethodRemoved,
  SubscriptionCanceled,
} from "./BillingAccount.command.ts";
import { PaymentProvider } from "./PaymentProvider.external.ts";

/** Syncs 1-click subscription cancellation, card removal, and account closure to Stripe. */
export class BillingSync extends Domain.Policy("BillingSync", {
  from: BillingAccount,
  on: [SubscriptionCanceled, PaymentMethodRemoved, BillingAccountClosed],
}) {}

export const BillingSyncLive = BillingSync.toLayer(
  Effect.gen(function* () {
    const payments = yield* PaymentProvider;

    return Effect.fn(function* ({ event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          BillingAccountClosed: Effect.fn(function* (closed) {
            const cancelEffect =
              closed.stripeSubscriptionId !== null
                ? payments
                    .cancelSubscription({
                      cancelImmediately: true,
                      stripeSubscriptionId: closed.stripeSubscriptionId,
                      workspaceId: closed.workspaceId,
                    })
                    .pipe(
                      Effect.asVoid,
                      Effect.catchTag("PaymentSyncFailed", () => Effect.void),
                    )
                : Effect.void;

            const detachEffect =
              closed.stripeCustomerId !== null
                ? payments
                    .detachPaymentMethods({
                      stripeCustomerId: closed.stripeCustomerId,
                      workspaceId: closed.workspaceId,
                    })
                    .pipe(
                      Effect.asVoid,
                      Effect.catchTag("PaymentSyncFailed", () => Effect.void),
                    )
                : Effect.void;

            yield* Effect.all([cancelEffect, detachEffect], { concurrency: 2, discard: true });
          }),
          PaymentMethodRemoved: (removed) =>
            removed.stripeCustomerId === null
              ? Effect.void
              : payments
                  .detachPaymentMethods({
                    stripeCustomerId: removed.stripeCustomerId,
                    workspaceId: removed.workspaceId,
                  })
                  .pipe(Effect.catchTag("PaymentSyncFailed", () => Effect.void)),
          SubscriptionCanceled: (canceled) =>
            canceled.stripeSubscriptionId === null
              ? Effect.void
              : payments
                  .cancelSubscription({
                    cancelImmediately: canceled.cancelImmediately,
                    stripeSubscriptionId: canceled.stripeSubscriptionId,
                    workspaceId: canceled.workspaceId,
                  })
                  .pipe(Effect.catchTag("PaymentSyncFailed", () => Effect.void)),
        }),
      );
    });
  }),
);
