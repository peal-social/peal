import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { InvitationCancelled } from "../Invitation/Invite.command.ts";
import { StillShared } from "./StillShared.rejection.ts";

/**
 * The workspace is being deleted: from now on nobody acts in it, and its
 * erasure reaches every model. `deletedBy` is the owner who asked, or null
 * when the closing of its only member's account did.
 */
export class WorkspaceDeleted extends Domain.Event("WorkspaceDeleted", {
  deletedBy: Schema.NullOr(UserId),
}) {}

/** The name typed is not the workspace's: nothing is deleted. */
export class NameMismatch extends Domain.Rejection(
  "NameMismatch",
  {},
  {
    httpApiStatus: 422,
    description: "The name typed again is not the workspace's own: nothing was deleted.",
  },
) {}

/**
 * Delete a workspace, for good, with everything every model holds of it.
 * An owner, in their own session, types its name again. The closing of an
 * account deletes the workspaces it alone belongs to the same way, as the
 * system, and only while it is still alone in it (StillShared).
 */
export class DeleteWorkspace extends Domain.Command(
  "DeleteWorkspace",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, name: Schema.String },
    events: [InvitationCancelled, WorkspaceDeleted],
    rejects: [MissingPermission, PersonRequired, WorkspaceNotFound, NameMismatch, StillShared],
    reply: { deleted: Schema.Boolean },
  },
  {
    description:
      "Deletes the workspace for good, with its posts, files, social accounts, figures, inbox, webhooks and everything else it holds; its subscription ends. Owners only, in their own session, typing its name again. What the law has Peal keep stays apart.",
  },
) {}
