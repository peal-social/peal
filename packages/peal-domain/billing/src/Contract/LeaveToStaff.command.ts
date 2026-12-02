import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { StaffReasonForRequest } from "./Request.ts";

/** The request waits for staff, and why. Its sender is told a person will look at it. */
export class RequestLeftToStaff extends Domain.Event("RequestLeftToStaff", {
  why: StaffReasonForRequest,
  customerId: Schema.NullOr(WorkspaceId),
}) {}

/**
 * Leave a request to staff: no contract found for its address, its link
 * not followed in time, or the payment provider refusing what it was asked.
 * It never waits unseen. A request no longer open stays as it is, and so
 * does one tied to its contract, unless the provider refused it: the
 * provider may have been asked already, and what it did is recorded.
 * Never refused.
 */
export class LeaveToStaff extends Domain.Command(
  "LeaveToStaff",
  {
    input: { requestId: ContractRequestId, why: StaffReasonForRequest },
    events: [RequestLeftToStaff],
  },
  { description: "Leaves a request to staff, saying why. Never refused." },
) {}
