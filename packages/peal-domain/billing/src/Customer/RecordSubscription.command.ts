import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PaidPlan } from "../Plan.ts";
import { CustomerClosed } from "./CloseCustomer.command.ts";
import { PeakRaised } from "./StartDay.command.ts";
import { SubscriptionStatus } from "./Subscription.ts";

/** A subscription changed, as the payment provider said it at `at`. Its plan is what the customer keeps for it. */
export class SubscriptionChanged extends Domain.Event("SubscriptionChanged", {
  subscriptionId: Schema.NonEmptyString,
  plan: PaidPlan,
  status: SubscriptionStatus,
  at: Schema.DateTimeUtc,
  providerCustomerId: Schema.NonEmptyString,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * A second per-social-account subscription of one customer: two checkouts finished
 * together. The newer by start is ended at once, without a charge; `kept`
 * stays.
 */
export class DuplicateSubscriptionFound extends Domain.Event("DuplicateSubscriptionFound", {
  subscriptionId: Schema.NonEmptyString,
  kept: Schema.NonEmptyString,
}) {}

/**
 * Report a subscription event of the payment provider. The webhook's
 * adapter sends it with the provider's event id as the command id, so a
 * repeated delivery applies once. Events arrive in any order: one older
 * than what the customer holds for the subscription, or of the same second
 * but an earlier stage of its life, changes nothing. A price the server no
 * longer lists comes as a null plan, and the plan held stands. A fact
 * already true at the provider, so never refused.
 */
export class RecordSubscription extends Domain.Command(
  "RecordSubscription",
  {
    input: {
      customerId: WorkspaceId,
      subscriptionId: Schema.NonEmptyString,
      /** Null when the price is none this server lists. */
      plan: Schema.NullOr(PaidPlan),
      status: SubscriptionStatus,
      /** When the provider says the event happened. */
      occurredAt: Schema.DateTimeUtc,
      providerCustomerId: Schema.NonEmptyString,
      startedAt: Schema.NullOr(Schema.DateTimeUtc),
    },
    events: [SubscriptionChanged, DuplicateSubscriptionFound, PeakRaised, CustomerClosed],
  },
  {
    description:
      "Records a subscription event of the payment provider, under the provider's event id. An older event, or one of the same second at an earlier stage, changes nothing. Never refused.",
  },
) {}
