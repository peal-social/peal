import * as Schema from "effect/Schema";

/** An authority's request as staff record it: an id their client makes, such as a UUID. */
export const RequestId = Schema.String.check(Schema.isPattern(/^[\w-]{1,128}$/u)).pipe(
  Schema.brand("RequestId"),
);
export type RequestId = typeof RequestId.Type;
