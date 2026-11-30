import * as Schema from "effect/Schema";

/**
 * One change a conversation asked the person to approve. It is the id of
 * the command that asked, which a session's tool call gives: the model
 * never chooses it, and a call that runs again asks once.
 */
export const ApprovalId = Schema.String.pipe(Schema.brand("ApprovalId"));
export type ApprovalId = typeof ApprovalId.Type;
