import * as Domain from "@alchemy.run/domain";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ApprovalId } from "./Approval.id.ts";
import { ApprovalExpired } from "./ApprovalExpired.event.ts";

/**
 * The deadline of a change shown to its person, 24 hours on: unanswered, it
 * expires, and the person asks again. Never refused; one answered records
 * nothing.
 */
export class ExpireApproval extends Domain.Command(
  "ExpireApproval",
  {
    input: { conversationId: ConversationId, approvalId: ApprovalId },
    events: [ApprovalExpired],
  },
  { description: "Expires a change its person did not answer in time." },
) {}
