import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FailureReason } from "./BoostState.ts";

/**
 * The boost could not be made, and nothing of it ran: it commits nothing
 * from now on. `code` is the network's code when the network refused, never
 * its message.
 */
export class BoostFailed extends Domain.Event("BoostFailed", {
  reason: FailureReason,
  code: Schema.NullOr(Schema.String),
}) {}
