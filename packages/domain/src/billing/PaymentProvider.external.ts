import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Schema from "effect/Schema";
import { StripeId } from "./BillingAccount.command.ts";

export class PaymentSyncFailed extends Schema.TaggedError<
  PaymentSyncFailed,
  { readonly brand: unique symbol }
>()("PaymentSyncFailed", { reason: Schema.String }) {}

/** External payment provider boundary implemented via `@distilled.cloud/stripe` in `packages/server`. */
export class PaymentProvider extends Domain.ExternalSystem("PaymentProvider", {
  cancelSubscription: {
    args: {
      cancelImmediately: Schema.Boolean,
      stripeSubscriptionId: StripeId,
      workspaceId: WorkspaceId,
    },
    error: PaymentSyncFailed,
    success: { canceled: Schema.Boolean },
  },
  detachPaymentMethods: {
    args: {
      stripeCustomerId: StripeId,
      workspaceId: WorkspaceId,
    },
    error: PaymentSyncFailed,
    success: { detachedCount: Schema.Int },
  },
}) {}
