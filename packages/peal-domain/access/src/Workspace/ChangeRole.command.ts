import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Role } from "peal-domain-shared/Role";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { LastOwner } from "./LastOwner.rejection.ts";
import { MemberNotFound } from "./MemberNotFound.rejection.ts";
import { Membership } from "./Membership.ts";

/** A member's role changed. They hold the new one alone. */
export class RoleChanged extends Domain.Event("RoleChanged", { userId: UserId, role: Role }) {}

/**
 * Give a member another role. Needs member:update; making someone an owner,
 * or changing an owner's role, needs owner:manage, which owners alone hold.
 * The last owner keeps their role.
 */
export class ChangeRole extends Domain.Command(
  "ChangeRole",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, userId: UserId, role: Role },
    events: [RoleChanged],
    rejects: [MissingPermission, MemberNotFound, LastOwner],
    reply: { members: Membership },
  },
  {
    description:
      "Gives a member another role; a member holds exactly one. Needs member:update, which owners and admins hold. Making someone an owner, or changing an owner's role, needs owner:manage, which owners alone hold. The workspace's last owner cannot change their role. Answers the members as they now stand.",
  },
) {}
