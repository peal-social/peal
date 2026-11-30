import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ApprovalId } from "./Approval.id.ts";

/**
 * A requested change cannot be shown whole (what it acts on does not read,
 * or not for this person), so it is never asked: the session is told why,
 * and nothing is done.
 */
export class ApprovalWithdrawn extends Domain.Event("ApprovalWithdrawn", {
  approvalId: ApprovalId,
  reason: Schema.String,
}) {}

/** Withdraw a requested change that cannot be shown. Sent by the `Presentation` policy; never refused. */
export class WithdrawApproval extends Domain.Command(
  "WithdrawApproval",
  {
    input: { conversationId: ConversationId, approvalId: ApprovalId, reason: Schema.String },
    events: [ApprovalWithdrawn],
  },
  { description: "Withdraws a change the agent asked for that cannot be shown whole." },
) {}
