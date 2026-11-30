import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InvitationCancelled } from "./Invite.command.ts";
import { InvitationId } from "./Invitation.id.ts";
import { InvitationNotFound } from "./InvitationNotFound.rejection.ts";

/** Withdraw a pending invitation. Needs invitation:cancel; its link stops working. */
export class CancelInvitation extends Domain.Command(
  "CancelInvitation",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, invitationId: InvitationId },
    events: [InvitationCancelled],
    rejects: [MissingPermission, InvitationNotFound],
  },
  {
    description:
      "Withdraws a pending invitation, whose link then stops working. Needs invitation:cancel, which owners and admins hold.",
  },
) {}
