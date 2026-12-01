import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RequestChannel, RequestKind } from "./Request.ts";
import { Sender } from "./Sender.ts";

/**
 * A request to cancel a contract or to withdraw from it came, at
 * `receivedAt`, the moment that counts however late it is applied: the
 * proof of what was asked and when. From a member's session it names the
 * paying workspace (`customerId`) and who sent it; from the form, who the
 * sender says they are, and no contract yet.
 */
export class RequestReceived extends Domain.Event("RequestReceived", {
  kind: RequestKind,
  channel: RequestChannel,
  customerId: Schema.NullOr(WorkspaceId),
  by: Schema.NullOr(UserId),
  receivedAt: Schema.DateTimeUtc,
  /** When its sender wants the contract to end, for a cancellation, if they said (D215-2, 4°). */
  desiredAt: Schema.NullOr(Schema.DateTimeUtc),
  sender: Schema.NullOr(Sender),
}) {}
