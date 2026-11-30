import * as Domain from "@alchemy.run/domain";

/**
 * No workspace has this id, or none the caller may act in: the session
 * answers both the same, so a caller learns nothing of workspaces they are
 * not in.
 */
export class WorkspaceNotFound extends Domain.Rejection(
  "WorkspaceNotFound",
  {},
  { httpApiStatus: 404, description: "No workspace has this id, or you are not a member of it." },
) {}
