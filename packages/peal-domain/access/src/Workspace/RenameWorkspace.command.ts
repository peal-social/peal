import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { WorkspaceName } from "./Slug.id.ts";

/** The workspace goes by another name. */
export class WorkspaceRenamed extends Domain.Event("WorkspaceRenamed", { name: WorkspaceName }) {}

/** Give the workspace another name. Needs organization:update; its slug stays. */
export class RenameWorkspace extends Domain.Command(
  "RenameWorkspace",
  {
    middleware: [Session, Audited],
    input: { workspaceId: WorkspaceId, name: WorkspaceName },
    events: [WorkspaceRenamed],
    rejects: [MissingPermission, WorkspaceNotFound],
    reply: { name: Schema.String },
  },
  {
    description:
      "Gives the workspace another name, one line of up to 80 characters. Needs organization:update, which owners and admins hold. Its slug does not change.",
  },
) {}
