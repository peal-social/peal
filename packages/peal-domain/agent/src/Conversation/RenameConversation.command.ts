import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { maxTitle } from "../Limits.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNamed } from "./ConversationNamed.event.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { Summary } from "./Summary.ts";

/**
 * Name a conversation: the person, or their agent after its first answer.
 * The agent's title costs no request of the quota: it is part of the turn
 * it answered in.
 */
export class RenameConversation extends Domain.Command(
  "RenameConversation",
  {
    middleware: [Session, Audited],
    input: {
      conversationId: ConversationId,
      title: Schema.String.check(Schema.isPattern(/^[^\s][^\n\r]*$/), Schema.isMaxLength(maxTitle)),
    },
    events: [ConversationNamed],
    rejects: [MissingPermission, ConversationNotFound],
    reply: Summary,
  },
  {
    description:
      "Names one of your conversations, in one line of at most 120 characters. Needs assistant:use.",
  },
) {}
