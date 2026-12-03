import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequestId } from "./ContractRequest.id.ts";

/**
 * The contract a form's request was tied to is gone (its paying workspace
 * deleted, on its own or as its owner closed their account): what the
 * sender wrote is kept `unmatchedRetentionYears` from `releasedAt`, the
 * period in which a claim about it can still be brought, then forgotten.
 */
export class SenderReleased extends Domain.Event("SenderReleased", {
  releasedAt: Schema.DateTimeUtc,
}) {}

/**
 * Start the end of a tied sender's retention, as its workspace is erased:
 * a form's request tied to the contract of `customerId`, not forgotten and
 * not released already. Anything else (a request tied since to another
 * contract) records nothing. Sent by the server's erasure,
 * once per request; never refused.
 */
export class ReleaseSender extends Domain.Command(
  "ReleaseSender",
  {
    input: { requestId: ContractRequestId, customerId: WorkspaceId },
    events: [SenderReleased],
  },
  {
    description:
      "Starts the end of a tied form sender's retention once its contract's workspace is gone. Never refused.",
  },
) {}
