import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { initialCustomer } from "../Customer/CustomerState.ts";
import { Standing, entitlementOf } from "../Customer/Entitlements.ts";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { Units } from "../Meter.ts";
import { Plan } from "../Plan.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { PlanLimits, type RateCard } from "../RateCard.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";

/** No limit at all, as on a server that does not bill. */
const unlimited: PlanLimits = { accounts: null, members: null, scheduledPosts: null, assistantRequests: null, mediaStorage: null };

/** What a plan allows, for a customer with `accounts` connected. */
export const limitsOf = (card: RateCard, plan: Plan, freeTier: boolean, accounts: number): PlanLimits =>
  plan === "free"
    ? {
        accounts: freeTier ? card.freeAccounts : 0,
        members: null,
        scheduledPosts: null,
        assistantRequests: 0,
        mediaStorage: card.storage.withoutPaymentMethod,
      }
    : plan === "payAsYouGo"
      ? {
          accounts: null,
          members: null,
          scheduledPosts: null,
          assistantRequests: card.payingAssistantRequests,
          mediaStorage: Math.max(card.storage.minimum, card.storage.perAccount * accounts),
        }
      : card.legacyPlans[plan];

/**
 * What a workspace's customer may hold, pooled across the workspaces it
 * pays for: its plan's limits, and how many accounts it may connect, which
 * per-account pricing bounds until a first invoice is paid. Each model
 * checks its own limit with it, under its own aggregate, when something is
 * added. All null on a server that does not bill. Internal: only the
 * in-process InternalApi serves it.
 */
export class Limits extends Domain.Query(
  "Limits",
  {
    input: {
      workspaceId: WorkspaceId,
      /** The accounts connected across the customer, which media storage grows with. */
      accounts: Units,
    },
    success: Schema.Struct({
      /** Null on a server that does not bill, or for a workspace billed to none yet (read as a fresh customer). */
      customerId: Schema.NullOr(WorkspaceId),
      plan: Schema.NullOr(Plan),
      standing: Schema.NullOr(Standing),
      limits: PlanLimits,
      /** The accounts it may hold once one more is connected; null for no end. */
      connectable: Schema.NullOr(Units),
    }),
    middleware: [Pricing],
  },
  {
    description:
      "What a workspace's customer may hold across the workspaces it pays for: accounts, members, posts a month, assistant requests a day, media bytes, and the accounts it may connect. Null for no limit.",
  },
) {}

export const LimitsLive = Limits.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const customers = yield* Customer;
    return Effect.fn(function* ({ workspaceId, accounts }) {
      const terms = yield* CurrentTerms;
      if (terms._tag === "Unmetered") {
        return { customerId: null, plan: null, standing: null, limits: unlimited, connectable: null };
      }
      const { customerId } = yield* workspaces.get(Workspace.ref(workspaceId));
      const customer = customerId === null ? initialCustomer : yield* customers.get(Customer.ref(customerId));
      const { plan, standing } = entitlementOf(customer);
      const limits = limitsOf(terms.card, plan, customer.freeTier, accounts);
      const connectable =
        limits.accounts === null && plan === "payAsYouGo" && !customer.paid ? terms.card.accountsUntilPaid : limits.accounts;
      return { customerId, plan, standing, limits, connectable };
    });
  }),
);
