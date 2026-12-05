import * as Schema from "effect/Schema";

/** A cross-channel contact record in a workspace's CRM (`<uuid>` or synthetic id). */
export const ContactId = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(128)).pipe(
  Schema.brand("ContactId"),
);
export type ContactId = typeof ContactId.Type;
