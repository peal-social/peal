import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { initialCustomer } from "../Customer/CustomerState.ts";
import { Standing, entitlementOf } from "../Customer/Entitlements.ts";
import { Units } from "../Meter.ts";
import { Plan } from "../Plan.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { PlanLimits } from "../RateCard.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { limitsOf, unlimited } from "./LimitsOf.ts";

/**
 * What a workspace's customer may hold, pooled across the workspaces it
 * pays for: its plan's limits, and how many social accounts it may connect, which
 * per-social-account pricing bounds until a first invoice is paid. Each model
 * checks its own limit with it, under its own aggregate, when something is
 * added. All null on a server that does not bill. Internal: only the
 * in-process InternalApi serves it.
 */
export class Limits extends Domain.Query(
  "Limits",
  {
    input: {
      workspaceId: WorkspaceId,
      /** The social accounts connected across the customer, which media storage grows with. */
      socialAccounts: Units,
    },
    success: Schema.Struct({
      /** Null on a server that does not bill, or for a workspace billed to none yet (read as a fresh customer). */
      customerId: Schema.NullOr(WorkspaceId),
      plan: Schema.NullOr(Plan),
      standing: Schema.NullOr(Standing),
      limits: PlanLimits,
      /** The social accounts it may hold once one more is connected; null for no end. */
      connectable: Schema.NullOr(Units),
      /** True while staff waived Peal's own limits for this customer. */
      limitOverride: Schema.Boolean,
    }),
    middleware: [Pricing],
  },
  {
    description:
      "What a workspace's customer may hold across the workspaces it pays for: social accounts, members, posts a month, assistant requests a day, media bytes, and the social accounts it may connect. Null for no limit.",
  },
) {}

export const LimitsLive = Limits.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const customers = yield* Customer;

    return Effect.fn(function* ({ workspaceId, socialAccounts }) {
      const terms = yield* CurrentTerms;
      if (terms._tag === "Unmetered") {
        return {
          customerId: null,
          plan: null,
          standing: null,
          limits: unlimited,
          connectable: null,
          limitOverride: false,
        };
      }
      const { customerId } = yield* workspaces.get(Workspace.ref(workspaceId));
      const customer =
        customerId === null ? initialCustomer : yield* customers.get(Customer.ref(customerId));

      const { plan, standing } = entitlementOf(customer);
      const limitOverride = customer.limitOverride === true;
      const limits = limitsOf(terms.card, plan, customer.freeTier, socialAccounts, limitOverride);
      const connectable =
        !limitOverride && limits.socialAccounts === null && plan === "payAsYouGo" && !customer.paid
          ? terms.card.socialAccountsUntilPaid
          : limits.socialAccounts;
      return { customerId, plan, standing, limits, connectable, limitOverride };
    });
  }),
);
