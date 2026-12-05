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
import { ConversationStatus } from "./ConversationStore.ts";

/** A member archived or reopened a direct conversation in Peal. */
export class ConversationStatusChanged extends Domain.Event("ConversationStatusChanged", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  status: ConversationStatus,
}) {}

/** Archive or reopen a direct conversation (`active` / `archived`). */
export class SetConversationStatus extends Domain.Command(
  "SetConversationStatus",
  {
    middleware: [Session, Audited, ConversationLookup],
    input: {
      conversationId: ConversationId,
      status: ConversationStatus,
    },
    events: [ConversationStatusChanged],
    rejects: [MissingPermission, ConsentNeeded, ConversationNotFound],
  },
  {
    description:
      "Updates a direct conversation's lifecycle status (`active` or `archived`). Needs messages:send.",
  },
) {}
