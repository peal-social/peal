import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ApprovalId } from "./Approval.id.ts";

/**
 * An approved change still read as the person saw it, at `version` of what
 * it acts on (a post's revision): it is made next. From here a run that
 * stopped makes it again under the approval's id, without reading it as
 * shown again: making it moves what it acts on, so a second check would
 * call a change made "changed".
 */
export class ChangeConfirmed extends Domain.Event("ChangeConfirmed", {
  approvalId: ApprovalId,
  version: Schema.Int,
}) {}

/** Record that an approved change still reads as shown, before it is made. Sent by the `Application` policy; never refused. */
export class ConfirmChange extends Domain.Command(
  "ConfirmChange",
  {
    input: { conversationId: ConversationId, approvalId: ApprovalId, version: Schema.Int },
    events: [ChangeConfirmed],
  },
  {
    description:
      "Records that an approved change still reads as its person saw it, before it is made.",
  },
) {}
