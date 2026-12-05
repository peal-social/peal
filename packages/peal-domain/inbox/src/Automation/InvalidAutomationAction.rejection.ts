import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export const ActionProblem = Schema.Literals([
  "tooManyVariations",
  "afterDmRequiresDmAndReply",
  "replyPolicyRequiresCommentReply",
  "neverPolicyRequiresDm",
  "tooManyButtons",
  "tooManyQuickReplies",
  "tooManyCards",
  "buttonsAndCardsMutuallyExclusive",
  "invalidButton",
  "invalidQuickReply",
  "invalidCard",
  "followerGateInstagramOnly",
  "sideEffectNotSupported",
  "alsoMatchInDmsRequiresDm",
  "invalidPlatformPostId",
  "emptyTriggers",
  "triggerInstagramOnly",
  "storyTriggerRequiresDm",
]);
export type ActionProblem = typeof ActionProblem.Type;

/** The automation's DM / public reply action configuration is inconsistent. */
export class InvalidAutomationAction extends Domain.Rejection(
  "InvalidAutomationAction",
  { problem: ActionProblem },
  {
    httpApiStatus: 400,
    description:
      "The automation's DM, comment reply variations, and publicReplyPolicy settings do not match.",
  },
) {}
