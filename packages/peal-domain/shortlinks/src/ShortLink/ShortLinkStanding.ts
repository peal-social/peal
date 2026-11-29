import * as Schema from "effect/Schema";

/** A short link as it stands: whether staff turned it off, and since when. */
export const ShortLinkStanding = {
  disabled: Schema.Boolean,
  disabledAt: Schema.NullOr(Schema.DateTimeUtc),
};
