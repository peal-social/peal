import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { RequestNotOpen } from "./RequestNotOpen.rejection.ts";
import { RequestTied } from "./RequestTied.event.ts";

/** The link was followed after it stopped working: 30 days after it was sent. */
export class ConfirmationExpired extends Domain.Rejection(
  "ConfirmationExpired",
  {},
  { httpApiStatus: 410, description: "The link emailed for this request no longer works." },
) {}

/**
 * Apply a form's request to the contract its sender chose, once they
 * followed the link emailed to their address: whoever follows it reads the
 * mailbox, as they would to choose a new password. The server checks the
 * link and that the address manages the chosen contract before it sends
 * this. Works once, while the link does; a request waiting for nothing of
 * the kind is refused.
 */
export class ConfirmRequest extends Domain.Command(
  "ConfirmRequest",
  {
    input: { requestId: ContractRequestId, customerId: WorkspaceId },
    events: [RequestTied],
    rejects: [RequestNotOpen, ConfirmationExpired],
  },
  {
    description:
      "Ties a form's request to the contract its sender chose through the emailed link. In process only.",
  },
) {}
