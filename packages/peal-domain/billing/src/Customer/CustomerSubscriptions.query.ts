import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Customer } from "./Customer.aggregate.ts";
import { SubscriptionStatus } from "./Subscription.ts";

export const CustomerSubscriptionEntry = Schema.Struct({
  subscriptionId: Schema.String,
  billingAccountId: WorkspaceId,
  status: SubscriptionStatus,
});
export type CustomerSubscriptionEntry = typeof CustomerSubscriptionEntry.Type;

/**
 * Current subscription standing for a set of billing customers, read directly
 * from the `Customer` aggregates. Internal only (`billing-internal`), used by
 * scheduled Stripe reconciliation to compare Stripe active subscriptions
 * against the Billing domain's recorded state.
 */
export class CustomerSubscriptions extends Domain.Query(
  "CustomerSubscriptions",
  {
    input: {
      customerIds: Schema.Array(WorkspaceId),
    },
    success: Schema.Struct({
      subscriptions: Schema.Array(CustomerSubscriptionEntry),
    }),
  },
  {
    description:
      "Reads recorded provider subscriptions for a list of billing customer IDs for internal reconciliation.",
  },
) {}

export const CustomerSubscriptionsLive = CustomerSubscriptions.toLayer(
  Effect.gen(function* () {
    const customers = yield* Customer;

    return Effect.fn(function* ({ customerIds }) {
      const subscriptions: Array<CustomerSubscriptionEntry> = [];
      for (const customerId of customerIds) {
        const customer = yield* customers.get(Customer.ref(customerId));
        for (const [subscriptionId, subscription] of Object.entries(customer.subscriptions)) {
          subscriptions.push({
            subscriptionId,
            billingAccountId: customerId,
            status: subscription.status,
          });
        }
      }

      return { subscriptions };
    });
  }),
);
