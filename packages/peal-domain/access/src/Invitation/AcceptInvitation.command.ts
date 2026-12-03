import * as Domain from "@alchemy.run/domain";
import { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AlreadyMember } from "../Workspace/AddMember.command.ts";
import { Membership } from "../Workspace/Membership.ts";
import { AddressDigest } from "./AddressDigest.id.ts";
import { InvitationId } from "./Invitation.id.ts";
import { InvitationNotFound } from "./InvitationNotFound.rejection.ts";
import { NoRoom } from "./Invite.command.ts";
import { Room } from "./Room.middleware.ts";

/** Someone accepted an invitation and joined the workspace in its role. */
export class InvitationAccepted extends Domain.Event("InvitationAccepted", {
  invitationId: InvitationId,
  userId: UserId,
  role: Role,
}) {}

/**
 * Join a workspace by a pending invitation. Internal: the server sends it
 * for a person signed in, with the digest of the address their account
 * confirmed; the invitation must have gone to it, be pending and within its seven days,
 * and the plan must still have room.
 */
export class AcceptInvitation extends Domain.Command(
  "AcceptInvitation",
  {
    middleware: [Room],
    input: {
      workspaceId: WorkspaceId,
      invitationId: InvitationId,
      userId: UserId,
      addressDigest: AddressDigest,
    },
    events: [InvitationAccepted],
    rejects: [InvitationNotFound, AlreadyMember, NoRoom],
    reply: { members: Membership },
  },
  {
    description:
      "Adds a person to a workspace by an invitation sent to the address their account confirmed.",
  },
) {}
