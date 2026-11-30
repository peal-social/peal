import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** No workspace has this id. */
export class WorkspaceNotFound extends Domain.Rejection(
  "WorkspaceNotFound",
  { workspaceId: WorkspaceId },
  { httpApiStatus: 404, description: "No workspace has this id." },
) {}
