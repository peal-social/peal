import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Actor } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ConversationNotFound } from "../Conversation/ConversationNotFound.rejection.ts";
import { ApprovalId } from "./Approval.id.ts";
import { ApprovalNotPending } from "./ApprovalNotPending.rejection.ts";
import { Status } from "./Change.ts";

/** What the person approved is not what is shown now: read the change again before answering. */
export class DigestMismatch extends Domain.Rejection(
  "DigestMismatch",
  {},
  {
    httpApiStatus: 409,
    description: "The change shown has changed. Read it again before approving.",
  },
) {}

/**
 * The person approved a change as it was shown (`digest`), in person. It is
 * made next as `approvedBy`, with the permissions they hold at this moment,
 * and only if it still reads the same.
 */
export class ChangeApproved extends Domain.Event("ChangeApproved", {
  approvalId: ApprovalId,
  digest: Schema.String,
  approvedBy: Actor,
}) {}

/**
 * Approve a change the agent asked for, naming the digest of what was
 * shown. Only the conversation's person, in their own session: never the
 * agent's session, which acts as them but not in person, and whose prose
 * does not mention this command.
 */
export class ApproveChange extends Domain.Command(
  "ApproveChange",
  {
    middleware: [Session, Audited],
    input: { conversationId: ConversationId, approvalId: ApprovalId, digest: Schema.String },
    events: [ChangeApproved],
    rejects: [
      MissingPermission,
      PersonRequired,
      ConversationNotFound,
      ApprovalNotPending,
      DigestMismatch,
    ],
    reply: { status: Status },
  },
  {
    description:
      "Approves a change the agent asked for, exactly as it was shown: it is made next, as you, if it still reads the same. Needs assistant:use, in your own session.",
  },
) {}
