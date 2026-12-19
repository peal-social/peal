import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { policyRetryOptions, retryPolicyDelivery } from "../shared/PolicyRetry.ts";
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
                ? retryPolicyDelivery(
                    "BillingSync.cancelSubscription",
                    {
                      stripeSubscriptionId: closed.stripeSubscriptionId,
                      workspaceId: closed.workspaceId,
                    },
                    payments.cancelSubscription({
                      cancelImmediately: true,
                      stripeSubscriptionId: closed.stripeSubscriptionId,
                      workspaceId: closed.workspaceId,
                    }),
                  )
                : Effect.void;

            const detachEffect =
              closed.stripeCustomerId !== null
                ? retryPolicyDelivery(
                    "BillingSync.detachPaymentMethods",
                    {
                      stripeCustomerId: closed.stripeCustomerId,
                      workspaceId: closed.workspaceId,
                    },
                    payments.detachPaymentMethods({
                      stripeCustomerId: closed.stripeCustomerId,
                      workspaceId: closed.workspaceId,
                    }),
                  )
                : Effect.void;

            yield* Effect.all([cancelEffect, detachEffect], { concurrency: 2, discard: true });
          }),
          PaymentMethodRemoved: (removed) =>
            removed.stripeCustomerId === null
              ? Effect.void
              : retryPolicyDelivery(
                  "BillingSync.detachPaymentMethods",
                  {
                    stripeCustomerId: removed.stripeCustomerId,
                    workspaceId: removed.workspaceId,
                  },
                  payments.detachPaymentMethods({
                    stripeCustomerId: removed.stripeCustomerId,
                    workspaceId: removed.workspaceId,
                  }),
                ),
          SubscriptionCanceled: (canceled) =>
            canceled.stripeSubscriptionId === null
              ? Effect.void
              : retryPolicyDelivery(
                  "BillingSync.cancelSubscription",
                  {
                    stripeSubscriptionId: canceled.stripeSubscriptionId,
                    workspaceId: canceled.workspaceId,
                  },
                  payments.cancelSubscription({
                    cancelImmediately: canceled.cancelImmediately,
                    stripeSubscriptionId: canceled.stripeSubscriptionId,
                    workspaceId: canceled.workspaceId,
                  }),
                ),
        }),
      );
    });
  }),
  policyRetryOptions,
);
