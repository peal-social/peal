import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NotUnconfirmed } from "../Comment/ConfirmReply.command.ts";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationLookup } from "./ConversationLookup.middleware.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { MessageId } from "./Message.id.ts";

/**
 * A member looked on the platform for a message in doubt: it is there
 * (`found`, now sent), or it never went out (failed `notSent`, its outbound
 * message given back). Final.
 */
export class MessageConfirmed extends Domain.Event("MessageConfirmed", {
  messageId: MessageId,
  found: Schema.Boolean,
}) {}

/** The conversation has no message of the workspace's with this id. */
export class MessageNotFound extends Domain.Rejection(
  "MessageNotFound",
  { messageId: MessageId },
  {
    httpApiStatus: 404,
    description: "This conversation has no message sent from Peal with this id.",
  },
) {}

/** Say what a member found on the platform for a message Peal could not confirm. */
export class ConfirmMessage extends Domain.Command(
  "ConfirmMessage",
  {
    middleware: [Session, Audited, ConversationLookup],
    input: { conversationId: ConversationId, messageId: MessageId, found: Schema.Boolean },
    events: [MessageConfirmed],
    rejects: [
      MissingPermission,
      ConsentNeeded,
      ConversationNotFound,
      MessageNotFound,
      NotUnconfirmed,
    ],
  },
  {
    description:
      "Settles a message whose outcome Peal could not tell: found on the platform, it counts as sent; not found, as never sent. Needs messages:send.",
  },
) {}
