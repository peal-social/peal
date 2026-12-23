import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { retryPolicyDeliveryOrDie } from "../shared/PolicyRetry.ts";
import { BillingAccount } from "./BillingAccount.aggregate.ts";
import {
  BillingAccountClosed,
  PaymentMethodRemoved,
  StripeId,
  SubscriptionCanceled,
  XPostUsageRecorded,
} from "./BillingAccount.command.ts";
import { PaymentProvider } from "./PaymentProvider.external.ts";

/** Syncs 1-click subscription cancellation, card removal, account closure, and X overage invoice items to Stripe. */
export class BillingSync extends Domain.Policy("BillingSync", {
  from: BillingAccount,
  on: [SubscriptionCanceled, PaymentMethodRemoved, BillingAccountClosed, XPostUsageRecorded],
}) {}

export const BillingSyncLive = BillingSync.toLayer(
  Effect.gen(function* () {
    const payments = yield* PaymentProvider;

    return Effect.fn(function* ({ envelope, event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          BillingAccountClosed: Effect.fn(function* (closed) {
            const cancelEffect =
              closed.stripeSubscriptionId !== null
                ? retryPolicyDeliveryOrDie(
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
                ? retryPolicyDeliveryOrDie(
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

            // The final invoice needs the saved card, so cards are detached last.
            yield* cancelEffect;
            yield* detachEffect;
          }),
          PaymentMethodRemoved: (removed) =>
            removed.stripeCustomerId === null
              ? Effect.void
              : retryPolicyDeliveryOrDie(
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
              : retryPolicyDeliveryOrDie(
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
          XPostUsageRecorded: (recorded) => {
            const customerId =
              recorded.stripeCustomerId !== undefined &&
              recorded.stripeCustomerId !== null &&
              recorded.stripeCustomerId.length > 0
                ? StripeId.make(recorded.stripeCustomerId)
                : null;

            return recorded.billedCents <= 0 || customerId === null
              ? Effect.void
              : retryPolicyDeliveryOrDie(
                  "BillingSync.createInvoiceItem",
                  {
                    billedCents: String(recorded.billedCents),
                    stripeCustomerId: customerId,
                    workspaceId: recorded.workspaceId,
                  },
                  payments.createInvoiceItem({
                    amountCents: recorded.billedCents,
                    description: `Peal X API overage (${recorded.usageMonth ?? "current"} UTC)`,
                    idempotencyKey: `x-overage:${recorded.workspaceId}:${String(envelope.seq)}`,
                    stripeCustomerId: customerId,
                    ...(recorded.usageMonth !== undefined
                      ? { usageMonth: recorded.usageMonth }
                      : {}),
                    workspaceId: recorded.workspaceId,
                  }),
                );
          },
        }),
      );
    });
  }),
);
