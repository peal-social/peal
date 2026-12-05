import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** No approval request with this id exists for the automation in this workspace. */
export class ApprovalNotFound extends Domain.Rejection("ApprovalNotFound", {
  approvalId: Schema.String,
}) {}

/** The approval request was already approved, rejected, or expired. */
export class ApprovalAlreadyDecided extends Domain.Rejection("ApprovalAlreadyDecided", {
  approvalId: Schema.String,
  status: Schema.Literals(["approved", "rejected", "expired"]),
}) {}

/** The approval request has passed its expiration timestamp and cannot be approved. */
export class ApprovalExpired extends Domain.Rejection("ApprovalExpired", {
  approvalId: Schema.String,
  expiresAt: Schema.DateTimeUtc,
}) {}
