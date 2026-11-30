import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { MessagesUnavailable } from "./MessagesUnavailable.rejection.ts";
import { SocialAccountAdded } from "../Workspace/SocialAccountAdded.event.ts";
import { AccountLookup } from "./AccountLookup.middleware.ts";
import { SocialAccountNotFound } from "./SocialAccountNotFound.rejection.ts";

/**
 * A member turned the social account's messages on, in this workspace: they are
 * read from now on, the first read due at once.
 */
export class MessagesTurnedOn extends Domain.Event("MessagesTurnedOn", {
  workspaceId: WorkspaceId,
  platform: Platform,
  by: UserId,
}) {}

/**
 * Turn a social account's messages on: from then on its conversations are read
 * and members may answer them. Only an owner or an admin, in person
 * (`messages:manage`), on a social account whose sign-in grants its messages.
 * The command names the caller's workspace, which the switch is decided
 * with. Already on, it records nothing.
 */
export class TurnOnMessages extends Domain.Command(
  "TurnOnMessages",
  {
    middleware: [Session, Audited, AccountLookup],
    input: { socialAccountId: SocialAccountId, workspaceId: WorkspaceId },
    events: [MessagesTurnedOn, SocialAccountAdded],
    rejects: [MissingPermission, PersonRequired, SocialAccountNotFound, MessagesUnavailable],
  },
  {
    description:
      "Turns a social account's direct messages on: Peal reads its conversations from then on. In person only. Needs messages:manage.",
  },
) {}
