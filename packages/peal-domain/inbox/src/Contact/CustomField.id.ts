import * as Schema from "effect/Schema";

/** A workspace custom field definition identifier. */
export const CustomFieldId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(128)).pipe(
  Schema.brand("CustomFieldId"),
);
export type CustomFieldId = typeof CustomFieldId.Type;
