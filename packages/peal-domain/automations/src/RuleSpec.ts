import * as Schema from "effect/Schema";

/** The kind of automation entry managed in Peal's unified automations engine. */
export const AutomationKind = Schema.Literals([
  "event",
  "schedule",
  "sequence",
  "workflow",
  "ad_rule",
]);
export type AutomationKind = typeof AutomationKind.Type;

/** Lifecycle status of an automation rule. */
export const AutomationStatus = Schema.Literals(["draft", "active", "paused", "deleted"]);
export type AutomationStatus = typeof AutomationStatus.Type;

/** Subscribable event names that can trigger event automations. */
export const EventTriggerName = Schema.Literals([
  "post.failed",
  "post.published",
  "social_account.reconnect_needed",
  "comment.received",
  "message.received",
  "review.received",
  "boost.budget_reached",
]);
export type EventTriggerName = typeof EventTriggerName.Type;

/** Supported schedule polling intervals for scheduled automations. */
export const ScheduleInterval = Schema.Literals(["5m", "15m", "30m", "1h", "6h", "12h", "24h"]);
export type ScheduleInterval = typeof ScheduleInterval.Type;

/** Interval in milliseconds for each schedule cadence. */
export const scheduleIntervalMs: Readonly<Record<ScheduleInterval, number>> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "12h": 12 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

/** Supported comparison operators for automation condition evaluation. */
export const ConditionOperator = Schema.Literals([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "not_in",
  "contains",
  "not_contains",
  "starts_with",
  "matches",
  "exists",
  "not_exists",
  "has_tag",
  "not_has_tag",
]);
export type ConditionOperator = typeof ConditionOperator.Type;

/** Scalar or list literal compared in a condition. */
export const ConditionValue = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Null,
  Schema.Array(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
]);
export type ConditionValue = typeof ConditionValue.Type;

/** A single condition tested against a dotted fact path (`event.platform`, `metrics.likes`). */
export const Condition = Schema.Struct({
  fact: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  operator: ConditionOperator,
  value: Schema.optionalKey(ConditionValue),
});
export type Condition = typeof Condition.Type;

/** Event-driven trigger wired to Peal Announcements. */
export const EventTrigger = Schema.Struct({
  type: Schema.Literal("event"),
  event: EventTriggerName,
  filter: Schema.optionalKey(Schema.Array(Condition).check(Schema.isMaxLength(20))),
});
export type EventTrigger = typeof EventTrigger.Type;

/** Subject selector for scheduled post-check automations. */
export const SchedulePostSubject = Schema.Struct({
  each: Schema.Literal("post"),
  /** Window such as `24h`, `7d`, `30d` restricting how recently a post was published. */
  publishedWithin: Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  socialAccountIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
  platforms: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(20))),
});
export type SchedulePostSubject = typeof SchedulePostSubject.Type;

/** Scheduled check trigger evaluating subjects on an interval. */
export const ScheduleTrigger = Schema.Struct({
  type: Schema.Literal("schedule"),
  every: ScheduleInterval,
  subjects: SchedulePostSubject,
  filter: Schema.optionalKey(Schema.Array(Condition).check(Schema.isMaxLength(20))),
});
export type ScheduleTrigger = typeof ScheduleTrigger.Type;

/** Trigger definition for an automation. */
export const AutomationTrigger = Schema.Union([EventTrigger, ScheduleTrigger]);
export type AutomationTrigger = typeof AutomationTrigger.Type;

/** Notification channels supported by `notify.send`. */
export const NotifyChannel = Schema.Literals(["slack", "email", "webhook"]);
export type NotifyChannel = typeof NotifyChannel.Type;

/** Send an alert to Slack, email, or a webhook endpoint. */
export const NotifyStep = Schema.Struct({
  type: Schema.Literal("notify.send"),
  channel: NotifyChannel,
  /** Channel target: Slack webhook URL or channel id, recipient email, or HTTPS webhook URL. */
  target: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
});
export type NotifyStep = typeof NotifyStep.Type;

/** Call an external HTTPS webhook via Peal's SSRF-guarded outbound client. */
export const WebhookCallStep = Schema.Struct({
  type: Schema.Literal("webhook.call"),
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  method: Schema.optionalKey(Schema.Literals(["POST", "PUT"])),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  body: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
export type WebhookCallStep = typeof WebhookCallStep.Type;

/** Boost a matching published post through Peal's ads ceiling. */
export const BoostPostStep = Schema.Struct({
  type: Schema.Literal("ads.boost_post"),
  adAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  budgetAmount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  budgetKind: Schema.Literals(["total", "daily"]),
  currency: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(3)),
  durationDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 90 })),
});
export type BoostPostStep = typeof BoostPostStep.Type;

/** Enroll a contact into an active drip sequence. */
export const EnrollSequenceStep = Schema.Struct({
  type: Schema.Literal("enroll_sequence"),
  sequenceId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  contactIdPath: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  ),
});
export type EnrollSequenceStep = typeof EnrollSequenceStep.Type;

/** Pause an automation run and wait for human approval before running subsequent steps. */
export const ApprovalRequestStep = Schema.Struct({
  type: Schema.Literal("approval.request"),
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  summary: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  /** Expiration duration such as `1h`, `24h`, `7d` (defaults to `24h`). */
  expiresIn: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  ),
});
export type ApprovalRequestStep = typeof ApprovalRequestStep.Type;

/** Action steps an automation executes in sequence. */
export const AutomationStep = Schema.Union([
  NotifyStep,
  WebhookCallStep,
  BoostPostStep,
  EnrollSequenceStep,
  ApprovalRequestStep,
]);
export type AutomationStep = typeof AutomationStep.Type;

/** Full automation rule configuration (no end-user PII). */
export const AutomationSpec = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  kind: Schema.Literals(["event", "schedule"]),
  trigger: AutomationTrigger,
  conditions: Schema.optionalKey(Schema.Array(Condition).check(Schema.isMaxLength(20))),
  steps: Schema.Array(AutomationStep).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  cooldownSeconds: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 86_400 * 30 })),
  ),
  maxChangesPerDay: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
});
export type AutomationSpec = typeof AutomationSpec.Type;

const durationUnitMs: ReadonlyMap<string, number> = new Map([
  ["m", 60_000],
  ["h", 3_600_000],
  ["d", 86_400_000],
]);

/** Parse a compact duration string like `30m`, `24h`, `7d` into milliseconds; null if invalid. */
export const parseDurationMs = (input: string): number | null => {
  const match = /^(?<value>\d+)(?<unit>[mhd])$/u.exec(input.trim());
  if (match?.groups === undefined) return null;
  const amount = Number(match.groups["value"]);
  const unit = match.groups["unit"];
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  const factor = unit === undefined ? undefined : durationUnitMs.get(unit);
  return factor === undefined ? null : amount * factor;
};

/** Maximum automations allowed per workspace. */
export const maxAutomationsPerWorkspace = 200;

/** Maximum execution steps per single run (hard loop bound). */
export const maxStepsPerRun = 50;
