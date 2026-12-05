import * as Schema from "effect/Schema";

/** Branded identifier of an automation rule. */
export const AutomationId = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  Schema.brand("AutomationId"),
);
export type AutomationId = typeof AutomationId.Type;
