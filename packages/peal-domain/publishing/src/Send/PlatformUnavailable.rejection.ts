import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The platform could not be reached, or said it is down, and took nothing:
 * trying later is safe. `code` names a cause only the server's operator can
 * fix (`operatorRefusalCodes`).
 */
export class PlatformUnavailable extends Domain.Rejection("PlatformUnavailable", {
  code: Schema.NullOr(Schema.String),
}) {}
