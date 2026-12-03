import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FollowUpId } from "./FollowUp.id.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { Facts } from "./FollowUpState.ts";

/** A rule armed a follow-up on a target that went live: due at `dueAt`, within its window. */
export class FollowUpArmed extends Domain.Event("FollowUpArmed", {
  ...Facts,
  dueAt: Schema.DateTimeUtc,
}) {}

/**
 * Arm a follow-up on a published target. Sent by `FollowUpArming` and
 * `RuleArming`, keyed by target and kind: one armed, sent or given up stays
 * as it is, so a post is never followed up twice the same way; one given
 * up as its rule ended is armed again by another rule, and so is one still
 * waiting (armed or due, its call not begun) for a rule that ended, which
 * the sender names in `replaces` once it read that rule ended.
 */
export class ArmFollowUp extends Domain.Command(
  "ArmFollowUp",
  {
    input: {
      followUpId: FollowUpId,
      ...Facts,
      dueAt: Schema.DateTimeUtc,
      replaces: Schema.optionalKey(FollowUpRuleId),
    },
    events: [FollowUpArmed],
  },
  { description: "Arms a follow-up on a target that went live, once a target and kind." },
) {}
