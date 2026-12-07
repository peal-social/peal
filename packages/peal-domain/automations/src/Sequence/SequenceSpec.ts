import * as Schema from "effect/Schema";
import { parseDurationMs } from "../RuleSpec.ts";

/** Stop conditions that automatically end an active contact enrollment. */
const SequenceStopCondition = Schema.Literals(["reply", "tag_added", "unsubscribe"]);
type SequenceStopCondition = typeof SequenceStopCondition.Type;

/** WhatsApp approved template payload (permitted outside the 24h messaging window). */
const WhatsAppTemplatePayload = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  language: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(16)),
  parameters: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(500))).check(Schema.isMaxLength(20)),
  ),
});
type WhatsAppTemplatePayload = typeof WhatsAppTemplatePayload.Type;

/** One timed drip step inside a sequence (`after: "0m"`, `"1h"`, `"1d"`, ...). */
const SequenceStep = Schema.Struct({
  /** Delay relative to enrollment (step 0) or previous step (`0m`, `30m`, `2h`, `1d`, `7d`). */
  after: Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  /** Delivery channel (`dm` for 24h-window messaging, `whatsapp_template` for approved templates). */
  channel: Schema.optionalKey(Schema.Literals(["dm", "whatsapp_template"])),
  /** Text message body (supports `{{contact.*}}` template placeholders). */
  text: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000))),
  /** Optional media URLs attached to the step message. */
  mediaUrls: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048))).check(
      Schema.isMaxLength(10),
    ),
  ),
  /** Approved WhatsApp template payload when sending outside the 24h window. */
  template: Schema.optionalKey(WhatsAppTemplatePayload),
  /** Optional platform message tag (`HUMAN_AGENT` is strictly forbidden for automated sends). */
  tag: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
});
type SequenceStep = typeof SequenceStep.Type;

/** Optional nullable bounded string field shared by sequence specifications and enrollment commands. */
export const optionalBoundedString = (maxLength: number) =>
  Schema.String.check(Schema.isMaxLength(maxLength)).pipe(Schema.NullOr, Schema.optionalKey);

/** Full drip sequence configuration (contains no end-user PII). */
export const SequenceSpec = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: optionalBoundedString(500),
  socialAccountId: optionalBoundedString(160),
  platform: optionalBoundedString(64),
  stopOn: Schema.optionalKey(Schema.Array(SequenceStopCondition).check(Schema.isMaxLength(10))),
  steps: Schema.Array(SequenceStep).check(Schema.isMinLength(1), Schema.isMaxLength(30)),
});
export type SequenceSpec = typeof SequenceSpec.Type;

/** Static validator for a `SequenceSpec` enforcing durations, template requirements, and platform safety. */
export const validateSequenceSpec = (spec: SequenceSpec): ReadonlyArray<string> => {
  const violations: Array<string> = [];
  if (spec.steps.length === 0) {
    violations.push("Sequence must contain at least one step.");
  }
  for (let i = 0; i < spec.steps.length; i += 1) {
    const step = spec.steps[i];
    if (step === undefined) continue;
    const ms = parseDurationMs(step.after);
    if (ms === null || ms < 0) {
      violations.push(`Step ${i}: invalid duration '${step.after}'.`);
    }
    if (step.tag !== undefined && step.tag.toUpperCase() === "HUMAN_AGENT") {
      violations.push(
        `Step ${i}: HUMAN_AGENT message tag is strictly forbidden for automated sends.`,
      );
    }
    const channel = step.channel ?? (step.template !== undefined ? "whatsapp_template" : "dm");
    if (channel === "whatsapp_template" && step.template === undefined) {
      violations.push(`Step ${i}: whatsapp_template channel requires a template payload.`);
    }
    if (step.text === undefined && step.template === undefined) {
      violations.push(`Step ${i}: must specify either text or a WhatsApp template.`);
    }
  }
  return violations;
};
