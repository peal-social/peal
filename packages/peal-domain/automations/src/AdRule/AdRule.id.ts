import * as Schema from "effect/Schema";

/** Unique identifier of an automated ad rule. */
export const AdRuleId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).pipe(
  Schema.brand("AdRuleId"),
);
export type AdRuleId = typeof AdRuleId.Type;

/** Unique identifier of one ad rule activity log entry (undoable target). */
export const AdRuleActivityId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(160),
).pipe(Schema.brand("AdRuleActivityId"));
export type AdRuleActivityId = typeof AdRuleActivityId.Type;
