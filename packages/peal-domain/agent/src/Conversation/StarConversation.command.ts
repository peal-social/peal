import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { Summary } from "./Summary.ts";

/** A conversation was starred, or not any more. */
export class ConversationStarred extends Domain.Event("ConversationStarred", {
  starred: Schema.Boolean,
}) {}

/** Star a conversation, or take its star off. The person alone, in their own session. */
export class StarConversation extends Domain.Command(
  "StarConversation",
  {
    middleware: [Session, Audited],
    input: { conversationId: ConversationId, starred: Schema.Boolean },
    events: [ConversationStarred],
    rejects: [MissingPermission, PersonRequired, ConversationNotFound],
    reply: Summary,
  },
  {
    description:
      "Stars one of your conversations, or takes its star off. Needs assistant:use, in your own session.",
  },
) {}
