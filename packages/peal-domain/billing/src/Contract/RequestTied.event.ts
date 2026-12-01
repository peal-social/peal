import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RequestKind } from "./Request.ts";

/**
 * A form's request was tied to the contract of the paying workspace
 * `customerId`: by its sender, through the link emailed to their address,
 * or by staff once they knew the sender holds it, with their reason. It is
 * then decided as of when it was received.
 */
export class RequestTied extends Domain.Event("RequestTied", {
  customerId: WorkspaceId,
  kind: RequestKind,
  receivedAt: Schema.DateTimeUtc,
  by: Schema.Literals(["confirmation", "staff"]),
  staffId: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(StaffReason),
}) {}
