import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PaidPlan } from "../Plan.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { Money, RequestKind } from "./Request.ts";

/**
 * The payment provider carried the request out: the contract ends, or
 * ended, at `effectiveAt`, and `refunded` goes back to the payment method
 * used (null when nothing did).
 */
export class RequestApplied extends Domain.Event("RequestApplied", {
  customerId: WorkspaceId,
  kind: RequestKind,
  plan: PaidPlan,
  effectiveAt: Schema.DateTimeUtc,
  refunded: Schema.NullOr(Money),
}) {}

/** Record that the provider carried out what was decided, with what it gave back. Sent by the carrying policy; never refused. */
export class RecordApplied extends Domain.Command(
  "RecordApplied",
  {
    input: { requestId: ContractRequestId, refunded: Schema.NullOr(Money) },
    events: [RequestApplied],
  },
  {
    description: "Records that the payment provider carried out a decided request. Never refused.",
  },
) {}
