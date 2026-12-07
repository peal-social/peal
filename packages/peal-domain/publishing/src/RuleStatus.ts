import * as Schema from "effect/Schema";

/** Where a rule stands: active, paused by a member, or ended for a reason. */
export const ruleStatusOf = <Reason extends Schema.Top>(reason: Reason) =>
  Schema.Union([
    Schema.TaggedStruct("Active", {}),
    Schema.TaggedStruct("Paused", { pausedAt: Schema.DateTimeUtc }),
    Schema.TaggedStruct("Ended", { endedAt: Schema.DateTimeUtc, reason }),
  ]);
