import * as Schema from "effect/Schema";

/** Unique identifier of a human-in-the-loop automation approval request. */
export const ApprovalId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).pipe(
  Schema.brand("ApprovalId"),
);
export type ApprovalId = typeof ApprovalId.Type;
