import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The named chat workflow does not exist in this workspace or was deleted. */
export class WorkflowNotFound extends Domain.Rejection(
  "WorkflowNotFound",
  { workflowId: Schema.String },
  {
    httpApiStatus: 404,
    description: "No chat workflow with this id exists in the workspace.",
  },
) {}

/** The workflow graph failed static validation. */
export class InvalidWorkflowGraph extends Domain.Rejection(
  "InvalidWorkflowGraph",
  { violations: Schema.Array(Schema.String) },
  {
    httpApiStatus: 422,
    description: "The workflow graph violates structural or platform compliance rules.",
  },
) {}

/** Graph edits are only allowed while a workflow is in `draft` or `paused` status. */
export class WorkflowActiveEditRefused extends Domain.Rejection(
  "WorkflowActiveEditRefused",
  { workflowId: Schema.String },
  {
    httpApiStatus: 409,
    description:
      "Cannot edit a workflow graph while it is active: pause the workflow first, edit it, and reactivate.",
  },
) {}

/** The requested historical version does not exist on this workflow. */
export class WorkflowVersionNotFound extends Domain.Rejection(
  "WorkflowVersionNotFound",
  { workflowId: Schema.String, version: Schema.Int },
  {
    httpApiStatus: 404,
    description: "No version with this number exists on the workflow.",
  },
) {}

/** The requested workflow execution does not exist in this workspace. */
export class WorkflowExecutionNotFound extends Domain.Rejection(
  "WorkflowExecutionNotFound",
  { workflowId: Schema.String, executionId: Schema.String },
  {
    httpApiStatus: 404,
    description: "No workflow execution with this id exists.",
  },
) {}
