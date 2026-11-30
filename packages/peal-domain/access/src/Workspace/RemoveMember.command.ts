import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { LastOwner } from "./LastOwner.rejection.ts";
import { MemberNotFound } from "./MemberNotFound.rejection.ts";
import { Membership } from "./Membership.ts";

/** A member left the workspace, or was removed from it. */
export class MemberRemoved extends Domain.Event("MemberRemoved", { userId: UserId }) {}

/**
 * Remove a member, or leave. A member may always remove themself (leave);
 * removing someone else needs member:delete, and an owner owner:manage. The
 * last owner stays.
 */
export class RemoveMember extends Domain.Command(
  "RemoveMember",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, userId: UserId },
    events: [MemberRemoved],
    rejects: [MissingPermission, MemberNotFound, LastOwner],
    reply: { members: Membership },
  },
  {
    description:
      "Removes a member from the workspace; with your own user id, leaves it. Removing someone else needs member:delete, which owners and admins hold, and removing an owner needs owner:manage, which owners alone hold. The workspace's last owner cannot leave or be removed. Answers the members as they now stand.",
  },
) {}
