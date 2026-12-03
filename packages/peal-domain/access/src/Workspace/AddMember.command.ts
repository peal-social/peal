import * as Domain from "@alchemy.run/domain";
import { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { Membership } from "./Membership.ts";

/** The person is a member already: change their role instead. */
export class AlreadyMember extends Domain.Rejection(
  "AlreadyMember",
  {},
  { httpApiStatus: 409, description: "This person is a member of the workspace already." },
) {}

/** Someone joined the workspace, in one role. */
export class MemberAdded extends Domain.Event("MemberAdded", { userId: UserId, role: Role }) {}

/**
 * Add a person to a workspace in one role. Internal: the server sends it
 * once an invitation is accepted, after checking it; it has no middleware,
 * so only the in-process InternalApi serves it.
 */
export class AddMember extends Domain.Command(
  "AddMember",
  {
    input: { workspaceId: WorkspaceId, userId: UserId, role: Role },
    events: [MemberAdded],
    rejects: [WorkspaceNotFound, AlreadyMember],
    reply: { members: Membership },
  },
  {
    description:
      "Adds a person to a workspace in one role, once an invitation of theirs is accepted.",
  },
) {}
