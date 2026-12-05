import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationLookup } from "./ConversationLookup.middleware.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";

/** A member accepted a message request conversation into the main inbox. */
export class ConversationAccepted extends Domain.Event("ConversationAccepted", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
}) {}

/** Accept a message request conversation, moving it from `requests` to `inbox`. */
export class AcceptConversation extends Domain.Command(
  "AcceptConversation",
  {
    middleware: [Session, Audited, ConversationLookup],
    input: { conversationId: ConversationId },
    events: [ConversationAccepted],
    rejects: [MissingPermission, ConsentNeeded, ConversationNotFound],
  },
  {
    description:
      "Accepts a direct message request conversation into the inbox. Idempotent when already accepted. Needs messages:send.",
  },
) {}
