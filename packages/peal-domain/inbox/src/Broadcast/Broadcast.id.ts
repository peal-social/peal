import * as Schema from "effect/Schema";

/** A workspace messaging broadcast identifier. */
export const BroadcastId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(128)).pipe(
  Schema.brand("BroadcastId"),
);
export type BroadcastId = typeof BroadcastId.Type;
