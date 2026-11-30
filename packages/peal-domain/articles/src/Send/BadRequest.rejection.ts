import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The site refused the article as sent, or Peal refused to use the social account
 * (`refusalCodes`). `code` is the reason, for support; never content.
 */
export class BadRequest extends Domain.Rejection("BadRequest", { code: Schema.String }) {}
