import { Schema, SchemaAST } from "effect";

// Effect's own transformation between a `DateTime.Utc` and its ISO string,
// the one `Schema.DateTimeUtc` writes JSON with.
const [isoString] = Schema.DateTimeUtcFromString.ast.encoding ?? [];

if (isoString === undefined) {
  throw new Error("Schema.DateTimeUtcFromString has no encoding to reuse.");
}

/**
 * An instant in UTC: `Schema.DateTimeUtc`, written in JSON as the same ISO
 * 8601 string (`2026-11-29T10:00:00.000Z`), which the OpenAPI document
 * marks `format: date-time`. Effect writes the JSON side of a date from
 * the schema's own link, where an annotation of `Schema.DateTimeUtc` never
 * reaches, so the link is given again with the string annotated.
 */
export const InstantSchema = Schema.DateTimeUtc.annotate({
  toCodecJson: () =>
    new SchemaAST.Link(
      Schema.String.annotate({ format: "date-time" }).ast,
      isoString.transformation
    ),
});
