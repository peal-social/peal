import * as Schema from "effect/Schema";

/**
 * The query of a list read a page at a time: `cursor` is the `nextCursor`
 * of the page before, as given, and `limit` how many items a page holds,
 * between 1 and `maximum`.
 */
export const pageQuery = (maximum: number) => ({
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(1024)).annotate({
      description:
        "The `nextCursor` of the page before, as given. Leave it out for the first page.",
    }),
  ),
  limit: Schema.optionalKey(
    Schema.NumberFromString.pipe(
      Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }))),
    ).annotate({ description: `How many items a page holds, 1 to ${maximum}.` }),
  ),
});

/** The opaque cursor of the next page; null on the last one. */
export const nextCursor = Schema.NullOr(
  Schema.String.annotate({
    description: "Pass it as `cursor` for the next page; null on the last one.",
  }),
);

/** A page of a list: its items, and the cursor of the next one. */
export const pageOf = <S extends Schema.Top>(item: S, identifier: string) =>
  Schema.Struct({ items: Schema.Array(item), nextCursor }).annotate({ identifier });
