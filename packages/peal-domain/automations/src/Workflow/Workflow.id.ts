import * as Schema from "effect/Schema";

/** Branded identifier of a chat workflow (`wf_<id>`). */
export const WorkflowId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).pipe(
  Schema.brand("WorkflowId"),
);
export type WorkflowId = typeof WorkflowId.Type;

/** Branded identifier of one workflow execution (`exec_<id>`). */
export const ExecutionId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).pipe(
  Schema.brand("ExecutionId"),
);
export type ExecutionId = typeof ExecutionId.Type;
