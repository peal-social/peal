import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ApprovalExpired } from "../Approval/ApprovalExpired.event.ts";
import { maxFiles, maxMessageLength, maxPicked } from "../Limits.ts";
import { SkillId, SkillName } from "../Skill/Skill.ts";
import { SkillNotFound } from "../Skill/SkillNotFound.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNamed } from "./ConversationNamed.event.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { MessageId } from "./Message.id.ts";
import { Summary } from "./Summary.ts";

/** A skill a message picked, as it was named then. */
export const Picked = Schema.Struct({ skillId: SkillId, name: SkillName });

/**
 * The person wrote to the agent: their words, the skills they picked (as
 * named then) and the files they attached. Kept with the conversation for
 * its retention, never logged or traced.
 */
export class MessageSent extends Domain.Event("MessageSent", {
  messageId: MessageId,
  text: Schema.String,
  skills: Schema.Array(Picked),
  files: Schema.Array(MediaAssetId),
}) {}

/**
 * Write to the agent in a conversation. The session reads it next, with the
 * instructions of the skills picked beside it as data, never as its own
 * rules. A message expires every change still waiting for the person. The
 * same message sent twice is written once.
 */
export class SendMessage extends Domain.Command(
  "SendMessage",
  {
    middleware: [Session, Audited],
    input: {
      conversationId: ConversationId,
      workspaceId: WorkspaceId,
      userId: UserId,
      messageId: MessageId,
      text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxMessageLength)),
      skillIds: Schema.Array(SkillId).check(Schema.isMaxLength(maxPicked)),
      files: Schema.Array(MediaAssetId).check(Schema.isMaxLength(maxFiles)),
    },
    events: [MessageSent, ConversationNamed, ApprovalExpired],
    rejects: [MissingPermission, PersonRequired, ConversationNotFound, SkillNotFound],
    reply: Summary,
  },
  {
    description:
      "Writes to the agent in one of your conversations, with up to three of your skills and ten files. Needs assistant:use, in your own session.",
  },
) {}
