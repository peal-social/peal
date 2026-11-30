import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ApprovalId } from "./Approval.id.ts";

/**
 * A change that waited was not made: the person wrote again before
 * answering it (`newMessage`), or its time passed (`lapsed`). The session
 * is told it was not made.
 */
export class ApprovalExpired extends Domain.Event("ApprovalExpired", {
  approvalId: ApprovalId,
  why: Schema.Literals(["newMessage", "lapsed"]),
}) {}
