import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { RequestNotFound } from "./RequestNotFound.rejection.ts";
import { RequestNotOpen } from "./RequestNotOpen.rejection.ts";

/** Staff closed the request without applying it, and why. */
export class RequestClosed extends Domain.Event("RequestClosed", {
  by: Schema.String,
  reason: StaffReason,
  customerId: Schema.NullOr(WorkspaceId),
}) {}

/** Close a request that waits for staff without applying it, with the reason. Staff only. */
export class CloseRequest extends Domain.Command(
  "CloseRequest",
  {
    middleware: [Session, Audited],
    input: { requestId: ContractRequestId, reason: StaffReason },
    events: [RequestClosed],
    rejects: [StaffOnly, RequestNotFound, RequestNotOpen],
  },
  {
    description:
      "Closes a request to cancel or withdraw that waits for staff, without applying it, with the reason. Staff only.",
  },
) {}
