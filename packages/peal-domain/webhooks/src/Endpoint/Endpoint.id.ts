import * as Schema from "effect/Schema";

/** An endpoint's id, drawn by whoever creates it. */
export const EndpointId = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("EndpointId"),
);
export type EndpointId = typeof EndpointId.Type;
