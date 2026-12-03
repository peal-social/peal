import * as Schema from "effect/Schema";

/** An automation, named by the client that starts it (a UUID): sent again, it names the same one. */
export const AutomationId = Schema.String.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("AutomationId"),
);
export type AutomationId = typeof AutomationId.Type;
