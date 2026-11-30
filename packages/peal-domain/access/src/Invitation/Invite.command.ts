import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Role } from "peal-domain-shared/Role";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Email, InvitationId } from "./Invitation.id.ts";
import { Room } from "./Room.middleware.ts";

/** How long an invitation's link works. */
export const invitationDays = 7;

/** How many invitations a workspace may have pending at once. */
export const pendingLimit = 100;

/** The plan has no room for one more member: its pending invitations count as members. */
export class NoRoom extends Domain.Rejection(
  "NoRoom",
  { allowed: Schema.Int },
  {
    httpApiStatus: 403,
    description: "The workspace's plan allows no more members; pending invitations count. Change plan, or cancel an invitation.",
  },
) {}

/** The workspace has as many invitations pending as it may. */
export class TooManyInvitations extends Domain.Rejection(
  "TooManyInvitations",
  { limit: Schema.Int },
  { httpApiStatus: 429, description: "The workspace has as many pending invitations as it may. Cancel some first." },
) {}

/** Another invitation has this id: draw again. */
export class InvitationTaken extends Domain.Rejection(
  "InvitationTaken",
  {},
  { httpApiStatus: 409, description: "Another invitation has this id. Draw another." },
) {}

/**
 * Someone was invited to the workspace, in a role, until `expiresAt`. The
 * workspace's name as it was then goes with it, for the email.
 */
export class InvitationSent extends Domain.Event("InvitationSent", {
  invitationId: InvitationId,
  email: Schema.String,
  role: Role,
  invitedBy: UserId,
  expiresAt: Schema.DateTimeUtc,
  workspaceName: Schema.String,
}) {}

/** An invitation was withdrawn, by hand or by a newer one to the same address. */
export class InvitationCancelled extends Domain.Event("InvitationCancelled", { invitationId: InvitationId }) {}

/**
 * Invite someone to the workspace by their address, in one role, for seven
 * days. Needs invitation:create; inviting an owner needs owner:manage. The
 * plan must have room for one more member, pending invitations counted
 * (`Room` asks billing), and at most 100 may be pending. A newer invitation
 * to the same address replaces the pending one.
 */
export class Invite extends Domain.Command(
  "Invite",
  {
    middleware: [Session, Audited, Room],
    input: { workspaceId: WorkspaceId, invitationId: InvitationId, email: Email, role: Role },
    events: [InvitationSent, InvitationCancelled],
    rejects: [MissingPermission, WorkspaceNotFound, NoRoom, TooManyInvitations, InvitationTaken],
    reply: { invitationId: InvitationId, expiresAt: Schema.DateTimeUtc },
  },
  {
    description:
      "Invites someone to the workspace by their email address, in one role; the invitation is emailed and lasts seven days. Needs invitation:create, which owners and admins hold; inviting an owner needs owner:manage. The plan must have room for one more member, pending invitations counted. A new invitation to the same address replaces the pending one.",
  },
) {}
