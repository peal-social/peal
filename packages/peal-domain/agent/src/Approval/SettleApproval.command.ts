import * as Domain from "@alchemy.run/domain";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ApprovalId } from "./Approval.id.ts";
import { Outcome } from "./Change.ts";

/** An approved change ended: made, not made because it changed, or refused. */
export class ApprovalSettled extends Domain.Event("ApprovalSettled", {
  approvalId: ApprovalId,
  outcome: Outcome,
}) {}

/** Record how an approved change ended. Sent by the `Application` policy; never refused. */
export class SettleApproval extends Domain.Command(
  "SettleApproval",
  {
    input: { conversationId: ConversationId, approvalId: ApprovalId, outcome: Outcome },
    events: [ApprovalSettled],
  },
  { description: "Records how an approved change ended." },
) {}
