import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import type { FollowUpRuleApproved } from "./ApproveFollowUpRule.command.ts";
import type { FollowUpRuleChanged } from "./ChangeFollowUpRule.command.ts";
import type { FollowUpRulePaused } from "./PauseFollowUpRule.command.ts";
import type { FollowUpRuleResumed } from "./ResumeFollowUpRule.command.ts";
import type { FollowUpRuleStarted } from "./StartFollowUpRule.command.ts";
import type { FollowUpRuleEnded } from "./StopFollowUpRule.command.ts";
import { Scope, Trigger } from "./Terms.ts";

/**
 * Why a rule ended: a member stopped it, every follow-up it armed on its
 * post ended (`completed`), whoever started it can no longer publish
 * (`starterGone`), or its social account was disconnected (`socialAccountGone`). Stored:
 * add a name, never rename or remove one.
 */
export const EndReason = Schema.Literals([
  "stopped",
  "completed",
  "starterGone",
  "socialAccountGone",
]);
export type EndReason = typeof EndReason.Type;

/**
 * Whether what a rule sends was approved, where the workspace holds its
 * starter's posts: `NotNeeded` when they publish without one, `Pending`
 * until a member who approves posts approves it, `Approved` once one did.
 */
export const RuleApproval = Schema.Union([
  Schema.TaggedStruct("NotNeeded", {}),
  Schema.TaggedStruct("Pending", {}),
  Schema.TaggedStruct("Approved", { by: UserId, at: Schema.DateTimeUtc }),
]);
export type RuleApproval = typeof RuleApproval.Type;

export const RuleStatus = Schema.Union([
  Schema.TaggedStruct("Active", {}),
  Schema.TaggedStruct("Paused", { pausedAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Ended", { endedAt: Schema.DateTimeUtc, reason: EndReason }),
]);
export type RuleStatus = typeof RuleStatus.Type;

/** What a rule sends: a comment under the post, a repost of it, or both. */
export const Sends = {
  comment: Schema.NullOr(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(10_000))),
  repost: Schema.Boolean,
};

export const Kept = Schema.TaggedStruct("Kept", {
  workspaceId: WorkspaceId,
  scope: Scope,
  ...Sends,
  trigger: Trigger,
  starter: Starter,
  startedAt: Schema.DateTimeUtc,
  approval: RuleApproval,
  status: RuleStatus,
});
export type Kept = typeof Kept.Type;

export const RuleState = Schema.Union([Schema.TaggedStruct("Absent", {}), Kept]);
export type RuleState = typeof RuleState.Type;

const kept = (s: RuleState, f: (rule: Kept) => RuleState): RuleState =>
  s._tag === "Kept" ? f(s) : s;

// Folding a rule's events. The aggregate and its views share these.
export const ruleFold = {
  FollowUpRuleStarted: (_: RuleState, e: FollowUpRuleStarted, at: DateTime.Utc): RuleState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    scope: e.scope,
    comment: e.comment,
    repost: e.repost,
    trigger: e.trigger,
    starter: e.starter,
    startedAt: at,
    approval: e.approval,
    status: { _tag: "Active" },
  }),
  FollowUpRuleChanged: (s: RuleState, e: FollowUpRuleChanged): RuleState =>
    kept(s, (rule) => ({
      ...rule,
      comment: e.comment,
      repost: e.repost,
      trigger: e.trigger,
      approval: e.approval,
    })),
  FollowUpRulePaused: (s: RuleState, _: FollowUpRulePaused, at: DateTime.Utc): RuleState =>
    kept(s, (rule) => ({ ...rule, status: { _tag: "Paused", pausedAt: at } })),
  FollowUpRuleResumed: (s: RuleState, _: FollowUpRuleResumed): RuleState =>
    kept(s, (rule) => ({ ...rule, status: { _tag: "Active" } })),
  FollowUpRuleApproved: (s: RuleState, e: FollowUpRuleApproved, at: DateTime.Utc): RuleState =>
    kept(s, (rule) => ({ ...rule, approval: { _tag: "Approved", by: e.by, at } })),
  FollowUpRuleEnded: (s: RuleState, e: FollowUpRuleEnded, at: DateTime.Utc): RuleState =>
    kept(s, (rule) => ({ ...rule, status: { _tag: "Ended", endedAt: at, reason: e.reason } })),
};

/** The kinds a rule asks for. */
export const kindsOf = (rule: Kept): ReadonlyArray<"comment" | "repost"> => [
  ...(rule.comment === null ? [] : ["comment" as const]),
  ...(rule.repost ? ["repost" as const] : []),
];
