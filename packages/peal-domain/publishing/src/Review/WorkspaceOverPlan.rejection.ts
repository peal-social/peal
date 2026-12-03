import * as Domain from "@alchemy.run/domain";

/**
 * The workspace's plan has no room for the post now: the approval is not
 * taken and the post keeps waiting. A link's holder is told nothing more
 * of the workspace's plan.
 */
export class WorkspaceOverPlan extends Domain.Rejection(
  "WorkspaceOverPlan",
  {},
  {
    httpApiStatus: 409,
    description:
      "The post cannot be approved now. The workspace has been told nothing; try again later.",
  },
) {}
