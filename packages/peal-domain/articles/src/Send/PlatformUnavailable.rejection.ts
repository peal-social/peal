import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The site could not be reached, said it is down, or the social account's gate was
 * busy with another of its calls (`siteBusy`), and took nothing: trying
 * later is safe. The posts' rejection of the same name, in the same shape.
 */
export class PlatformUnavailable extends Domain.Rejection("PlatformUnavailable", {
  code: Schema.NullOr(Schema.String),
}) {}
