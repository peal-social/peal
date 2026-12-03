import * as Domain from "@alchemy.run/domain";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ConversationNotFound } from "../Conversation/ConversationNotFound.rejection.ts";
import { ApprovalId } from "./Approval.id.ts";
import { Change } from "./Change.ts";

/**
 * The agent asked the person to approve a change. Its id is the command's
 * that asked. Nothing is shown yet: the server reads first what the change
 * acts on, as the person may read it.
 */
export class ApprovalRequested extends Domain.Event("ApprovalRequested", {
  approvalId: ApprovalId,
  change: Change,
}) {}

/**
 * Ask the person to approve a change before it is made. Sent by the
 * agent's session, which acts as the person and may not make the change
 * itself: its prose mentions this command and not the change's. The person
 * is then shown exactly what the change does, and answers in person.
 */
export class RequestApproval extends Domain.Command(
  "RequestApproval",
  {
    middleware: [Session],
    input: { conversationId: ConversationId, change: Change },
    events: [ApprovalRequested],
    rejects: [MissingPermission, ConversationNotFound],
    reply: { approvalId: ApprovalId },
  },
  {
    description:
      "Asks the person to approve a change you may not make yourself: giving a post its time, or taking it back. They are shown exactly what it does, and you are told what they answered.",
  },
) {}
