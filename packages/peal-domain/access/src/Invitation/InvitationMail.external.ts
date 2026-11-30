import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InvitationId } from "./Invitation.id.ts";

/**
 * The email service, as invitations reach it: the server writes the email
 * (in the invitee's language when they have an account, else the
 * inviter's, with the inviter's name) and sends it.
 */
export class InvitationMail extends Domain.ExternalSystem("InvitationMail", {
  send: {
    args: {
      invitationId: InvitationId,
      workspaceId: WorkspaceId,
      workspaceName: Schema.String,
      email: Schema.String,
      role: Role,
      invitedBy: UserId,
    },
    success: Schema.Void,
  },
}) {}
