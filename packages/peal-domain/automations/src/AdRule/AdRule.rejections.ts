import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** The named automated ad rule does not exist in this workspace. */
export class AdRuleNotFound extends Domain.Rejection("AdRuleNotFound", {
  ruleId: Schema.String,
}) {}

/** An ad rule with this id already exists. */
export class AdRuleAlreadyExists extends Domain.Rejection("AdRuleAlreadyExists", {
  ruleId: Schema.String,
}) {}

/** The automated ad rule specification failed validation. */
export class InvalidAdRuleSpec extends Domain.Rejection("InvalidAdRuleSpec", {
  violations: Schema.Array(Schema.String),
}) {}

/** The requested ad rule activity entry does not exist in this workspace. */
export class AdRuleActivityNotFound extends Domain.Rejection("AdRuleActivityNotFound", {
  activityId: Schema.String,
}) {}

/** The ad rule activity entry cannot be undone (already undone, alert-only, or blocked). */
export class AdRuleActivityNotUndoable extends Domain.Rejection("AdRuleActivityNotUndoable", {
  activityId: Schema.String,
  reason: Schema.String,
}) {}
