import * as Schema from "effect/Schema";
import type { RuleState } from "./RuleState.ts";

/** Where a rule stands, as the commands that change it answer. */
export const RuleReply = {
  status: Schema.Literals(["Active", "Paused", "Ended"]),
  made: Schema.Int,
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
};

export const replyOf = (s: RuleState | ReadonlyArray<RuleState>) => {
  const rule = "_tag" in s ? s : s[0];
  return rule?._tag === "Kept"
    ? { status: rule.status._tag, made: rule.made, nextDueAt: rule.nextDueAt }
    : { status: "Ended" as const, made: 0, nextDueAt: null };
};
