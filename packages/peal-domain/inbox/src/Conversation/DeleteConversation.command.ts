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

/** A member deleted a direct conversation from Peal's inbox store. */
export class ConversationDeleted extends Domain.Event("ConversationDeleted", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
}) {}

/** Delete a direct conversation from Peal's inbox store. */
export class DeleteConversation extends Domain.Command(
  "DeleteConversation",
  {
    middleware: [Session, Audited, ConversationLookup],
    input: { conversationId: ConversationId },
    events: [ConversationDeleted],
    rejects: [MissingPermission, ConsentNeeded, ConversationNotFound],
  },
  {
    description:
      "Deletes a direct conversation and its stored messages from Peal's inbox. Needs messages:send.",
  },
) {}
