import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RefusalKind } from "./Refusal.ts";

// The ways the network answers a request it did not carry out, in the
// model's words. Never its message, which may quote what was sent.

/** The request left and no answer came: it may have been carried out. Never sent again as it is. */
export class OutcomeUnknown extends Domain.Rejection("OutcomeUnknown", {}) {}

/** The network answered that it did nothing, for a reason the model names, with its code. */
export class NetworkRefused extends Domain.Rejection("NetworkRefused", {
  kind: RefusalKind,
  code: Schema.NullOr(Schema.String),
}) {}

/** The network is out for now, or limits the account's rate: nothing was done. */
export class NetworkUnavailable extends Domain.Rejection("NetworkUnavailable", {
  code: Schema.NullOr(Schema.String),
  retryAfterMillis: Schema.NullOr(Schema.Int),
}) {}

/** The network refused the connection's token: nothing was done, and the person signs in again. */
export class TokenRejected extends Domain.Rejection("TokenRejected", {}) {}
