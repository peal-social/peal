import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * An automation wrote a reply on the account: `repliesToday` is how many
 * every automation wrote on it this UTC `day`, this one included.
 */
export class SocialAccountReplied extends Domain.Event("SocialAccountReplied", {
  day: Schema.String,
  repliesToday: Schema.Int,
}) {}
