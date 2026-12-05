import * as Schema from "effect/Schema";
import { Condition, NotifyChannel, parseDurationMs, ScheduleInterval } from "../RuleSpec.ts";

/** Ad entity level evaluated by an automated ad rule. */
export const AdObjectLevel = Schema.Literals(["campaign", "ad_set", "ad"]);
export type AdObjectLevel = typeof AdObjectLevel.Type;

/** Lookback window for aggregating ad performance metrics. */
export const AdLookbackWindow = Schema.Literals(["1d", "3d", "7d", "14d", "30d"]);
export type AdLookbackWindow = typeof AdLookbackWindow.Type;

/** Number of days corresponding to each lookback window literal. */
export const lookbackWindowToDays: { readonly [K in AdLookbackWindow]: number } = {
  "1d": 1,
  "3d": 3,
  "7d": 7,
  "14d": 14,
  "30d": 30,
};

/** Action performed when an automated ad rule matches an ad object. */
export const AdRuleActionType = Schema.Literals(["pause", "resume", "rebudget", "alert"]);
export type AdRuleActionType = typeof AdRuleActionType.Type;

/** Rebudgeting mode: percentage delta (e.g. +15 / -20) or flat minor-unit delta. */
export const RebudgetMode = Schema.Literals(["percent", "flat"]);
export type RebudgetMode = typeof RebudgetMode.Type;

/** Action definition for an automated ad rule. */
export const AdRuleAction = Schema.Struct({
  type: AdRuleActionType,
  mode: Schema.optionalKey(RebudgetMode),
  /** Positive increases budget (subject to `dailyRaiseLimit`), negative lowers budget. */
  delta: Schema.optionalKey(Schema.Number),
  minBudget: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  maxBudget: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  channel: Schema.optionalKey(NotifyChannel),
  target: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512))),
  message: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000))),
});
export type AdRuleAction = typeof AdRuleAction.Type;

/** Declarative specification of a scheduled automated ad rule. */
export const AdRuleSpec = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  adAccountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  level: AdObjectLevel,
  every: ScheduleInterval,
  lookback: AdLookbackWindow,
  filter: Schema.optionalKey(Schema.Array(Condition).check(Schema.isMaxLength(20))),
  action: AdRuleAction,
  /** Per-ad-object cooldown duration (e.g. `6h`, `24h`). */
  cooldown: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^\d+[mhd]$/u), Schema.isMaxLength(16)),
  ),
  /** Maximum actions this rule may apply per UTC day. */
  maxChangesPerDay: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  ),
});
export type AdRuleSpec = typeof AdRuleSpec.Type;

/** Validate an automated ad rule specification before persisting or running. */
export const validateAdRuleSpec = (spec: AdRuleSpec): ReadonlyArray<string> => {
  const violations: Array<string> = [];

  if (spec.cooldown !== undefined && parseDurationMs(spec.cooldown) === null) {
    violations.push(`Invalid cooldown duration '${spec.cooldown}'.`);
  }

  if (spec.action.type === "rebudget") {
    if (spec.action.mode === undefined) {
      violations.push("rebudget action requires mode ('percent' or 'flat').");
    }
    if (spec.action.delta === undefined || spec.action.delta === 0) {
      violations.push("rebudget action requires a non-zero delta.");
    }
    if (
      spec.action.mode === "percent" &&
      spec.action.delta !== undefined &&
      (spec.action.delta < -95 || spec.action.delta > 500)
    ) {
      violations.push("rebudget percent delta must be between -95 and 500.");
    }
    if (
      spec.action.minBudget != null &&
      spec.action.maxBudget != null &&
      spec.action.minBudget > spec.action.maxBudget
    ) {
      violations.push("rebudget minBudget cannot exceed maxBudget.");
    }
  }

  if (spec.action.type === "alert") {
    if (spec.action.channel === undefined) {
      violations.push("alert action requires channel ('slack', 'email', or 'webhook').");
    }
    if (spec.action.target === undefined || spec.action.target.trim().length === 0) {
      violations.push("alert action requires a non-empty target.");
    }
    if (
      (spec.action.channel === "slack" || spec.action.channel === "webhook") &&
      spec.action.target !== undefined &&
      !spec.action.target.startsWith("https://")
    ) {
      violations.push("alert slack/webhook target must be an HTTPS URL.");
    }
    if (spec.action.message === undefined || spec.action.message.trim().length === 0) {
      violations.push("alert action requires a non-empty message.");
    }
  }

  return violations;
};
