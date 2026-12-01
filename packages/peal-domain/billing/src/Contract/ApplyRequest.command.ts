import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { RequestNotFound } from "./RequestNotFound.rejection.ts";
import { RequestNotOpen } from "./RequestNotOpen.rejection.ts";
import { RequestTied } from "./RequestTied.event.ts";

/**
 * Tie a form's request the form could not apply by itself to the contract
 * of the paying workspace `customerId`, once staff know its sender holds
 * it, with their reason: it is applied as of the moment it was received,
 * and its sender told what became of it. Staff only.
 */
export class ApplyRequest extends Domain.Command(
  "ApplyRequest",
  {
    middleware: [Session, Audited],
    input: { requestId: ContractRequestId, customerId: WorkspaceId, reason: StaffReason },
    events: [RequestTied],
    rejects: [StaffOnly, RequestNotFound, RequestNotOpen],
  },
  {
    description:
      "Applies a request to cancel or withdraw that waits for staff to the paying workspace's contract, as of when it was received, with the reason. Staff only.",
  },
) {}
