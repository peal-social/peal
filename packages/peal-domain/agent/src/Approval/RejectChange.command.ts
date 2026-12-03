import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ConversationNotFound } from "../Conversation/ConversationNotFound.rejection.ts";
import { ApprovalId } from "./Approval.id.ts";
import { ApprovalNotPending } from "./ApprovalNotPending.rejection.ts";
import { Status } from "./Change.ts";

/** The person refused a change: nothing is done, and the session is told. */
export class ChangeRejected extends Domain.Event("ChangeRejected", { approvalId: ApprovalId }) {}

/** Refuse a change the agent asked for. The person alone, in their own session. */
export class RejectChange extends Domain.Command(
  "RejectChange",
  {
    middleware: [Session, Audited],
    input: { conversationId: ConversationId, approvalId: ApprovalId },
    events: [ChangeRejected],
    rejects: [MissingPermission, PersonRequired, ConversationNotFound, ApprovalNotPending],
    reply: { status: Status },
  },
  {
    description:
      "Refuses a change the agent asked for; nothing is done. Needs assistant:use, in your own session.",
  },
) {}
