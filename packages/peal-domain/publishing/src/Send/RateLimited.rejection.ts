import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The platform, or the gate's own limiter for the social account, refused before
 * taking anything. `retryAfterMillis` is how long it asked to wait, when it
 * said; `code` names a daily allowance (`dailyLimitCodes`).
 */
export class RateLimited extends Domain.Rejection("RateLimited", {
  code: Schema.NullOr(Schema.String),
  retryAfterMillis: Schema.NullOr(Schema.Int),
}) {}
