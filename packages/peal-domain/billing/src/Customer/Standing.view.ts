import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Plan } from "../Plan.ts";
import { Customer } from "./Customer.aggregate.ts";
import { CustomerState, initialCustomer } from "./CustomerState.ts";
import { Standing as StandingSchema, entitlementOf } from "./Entitlements.ts";

const StandingState = Schema.Struct({
  plan: Plan,
  standing: StandingSchema,
  freeTier: Schema.Boolean,
  paid: Schema.Boolean,
  spendCaps: CustomerState.fields.spendCaps,
  subscriptions: CustomerState.fields.subscriptions,
});
type StandingState = typeof StandingState.Type;

const entitled = (v: StandingState, subscriptions: StandingState["subscriptions"]): StandingState => {
  const { plan, standing } = entitlementOf({ ...initialCustomer, subscriptions });
  return { ...v, subscriptions, plan, standing };
};

/**
 * Where a customer stands: its plan, its standing for the meters, whether
 * it keeps the free tier, whether an invoice was paid, and its spend caps.
 * Only the paying workspace's members read it.
 */
export class Standing extends Domain.View(
  "Standing",
  {
    from: [Customer],
    key: Customer,
    middleware: [Session],
    rejects: [MissingPermission],
    state: StandingState,
    initial: {
      plan: "free",
      standing: "free",
      freeTier: true,
      paid: false,
      spendCaps: initialCustomer.spendCaps,
      subscriptions: {},
    },
    evolve: {
      CustomerOpened: (v) => v,
      SubscriptionChanged: (v, e) =>
        entitled(v, {
          ...v.subscriptions,
          [e.subscriptionId]: {
            plan: e.plan,
            status: e.status,
            at: e.at,
            providerCustomerId: e.providerCustomerId,
            startedAt: e.startedAt,
          },
        }),
      FirstInvoicePaid: (v) => ({ ...v, paid: true }),
      SpendCapSet: (v, e) => ({ ...v, spendCaps: { ...v.spendCaps, [e.group]: e.cents } }),
      PaymentMethodRequired: (v) => ({ ...v, freeTier: false }),
      FreeTierRestored: (v) => ({ ...v, freeTier: true }),
    },
  },
  {
    description:
      "Where the customer paying as this workspace stands: its plan, its standing for the meters (`free`, `payAsYouGo`, `pastDue`, `legacy`), whether it keeps its free tier, whether an invoice was paid, and its spend caps. Needs billing:read.",
  },
) {}

/** A member of the paying workspace with billing:read. */
export const StandingLive = Standing.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith("billing:read", request.key.id);
    }),
  ),
);
