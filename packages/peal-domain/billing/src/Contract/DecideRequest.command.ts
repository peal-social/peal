import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PaidPlan } from "../Plan.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { Contract, Credit, Ending, Refusal, RequestKind } from "./Request.ts";

/**
 * What the request does, decided once and kept before the payment provider
 * is asked anything: the subscription it ends, how and when, and what goes
 * back of each paid invoice. Carried out from this, under keys made from
 * the request, so a try that stops after the provider answered is taken up
 * as decided, and nothing is refunded twice.
 */
export class RequestDecided extends Domain.Event("RequestDecided", {
  customerId: WorkspaceId,
  kind: RequestKind,
  subscriptionId: Schema.NonEmptyString,
  plan: PaidPlan,
  /** Null for a withdrawal, which ends the subscription at once. */
  ending: Schema.NullOr(Ending),
  endsAt: Schema.DateTimeUtc,
  credits: Schema.Array(Credit),
  currency: Schema.NonEmptyString,
  invoiceNow: Schema.Boolean,
}) {}

/** The request found its contract, which could not be cancelled or withdrawn from, and why. */
export class RequestRefused extends Domain.Event("RequestRefused", {
  customerId: WorkspaceId,
  kind: RequestKind,
  refusal: Refusal,
}) {}

/**
 * Decide a request on its contract, as the payment provider described it,
 * or on none when the customer holds no subscription: sent by the deciding
 * policy. A request decided already is decided again exactly as before,
 * never from a subscription the provider changed since; one not waiting
 * for a decision stays as it is. Never refused.
 */
export class DecideRequest extends Domain.Command(
  "DecideRequest",
  {
    input: { requestId: ContractRequestId, contract: Schema.NullOr(Contract) },
    events: [RequestDecided, RequestRefused],
  },
  {
    description:
      "Decides a request on its contract as the payment provider describes it. Never refused.",
  },
) {}
