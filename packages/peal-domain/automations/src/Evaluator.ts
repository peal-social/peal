import type * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import type { AutomationSpec, Condition, EventTriggerName } from "./RuleSpec.ts";
import { parseDurationMs } from "./RuleSpec.ts";

/** Value stored in an automation fact or workflow variable bag. */
export type FactValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | DateTime.Utc
  | ReadonlyArray<FactValue>
  | FactRecord;

/** Readonly dictionary of dotted automation facts or workflow variables. */
export interface FactRecord {
  readonly [key: string]: FactValue;
}

/** Whether `value` is a non-null, non-array plain fact record. */
export const isFactRecord = (value: unknown): value is FactRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isIndexable = (value: unknown): value is FactRecord =>
  typeof value === "object" && value !== null;

/** Resolve a dotted path like `metrics.likes` or `post.platform` from a fact bag. */
export const resolvePath = <F extends Readonly<Record<string, unknown>>>(
  facts: F,
  path: string,
): unknown => {
  if (path in facts) return facts[path];
  const segments = path.split(".");
  let current: unknown = facts;
  for (const segment of segments) {
    if (!isIndexable(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
};

/** Evaluate a single condition against a fact bag. Pure and deterministic. */
export const evaluateCondition = <F extends Readonly<Record<string, unknown>>>(
  condition: Condition,
  facts: F,
): boolean => {
  const actual = resolvePath(facts, condition.fact);
  const expected = condition.value;

  switch (condition.operator) {
    case "exists":
      return actual !== undefined && actual !== null;
    case "not_exists":
      return actual === undefined || actual === null;
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "gt":
      return Predicate.isNumber(actual) && Predicate.isNumber(expected) && actual > expected;
    case "gte":
      return Predicate.isNumber(actual) && Predicate.isNumber(expected) && actual >= expected;
    case "lt":
      return Predicate.isNumber(actual) && Predicate.isNumber(expected) && actual < expected;
    case "lte":
      return Predicate.isNumber(actual) && Predicate.isNumber(expected) && actual <= expected;
    case "in":
      return Array.isArray(expected) && expected.some((item) => item === actual);
    case "not_in":
      return Array.isArray(expected) && !expected.some((item) => item === actual);
    case "contains": {
      if (Predicate.isString(actual) && Predicate.isString(expected)) {
        return actual.toLowerCase().includes(expected.toLowerCase());
      }
      if (Array.isArray(actual)) {
        return actual.some((item) => item === expected);
      }
      return false;
    }
    case "not_contains": {
      if (Predicate.isString(actual) && Predicate.isString(expected)) {
        return !actual.toLowerCase().includes(expected.toLowerCase());
      }
      if (Array.isArray(actual)) {
        return !actual.some((item) => item === expected);
      }
      return true;
    }
    case "starts_with":
      return (
        Predicate.isString(actual) &&
        Predicate.isString(expected) &&
        actual.toLowerCase().startsWith(expected.toLowerCase())
      );
    case "matches": {
      if (!Predicate.isString(actual) || !Predicate.isString(expected) || expected.length > 128) {
        return false;
      }
      try {
        return new RegExp(expected, "iu").test(actual);
      } catch {
        return false;
      }
    }
    case "has_tag":
      return (
        Array.isArray(actual) &&
        Predicate.isString(expected) &&
        actual.some(
          (tag) => Predicate.isString(tag) && tag.toLowerCase() === expected.toLowerCase(),
        )
      );
    case "not_has_tag":
      return (
        !Array.isArray(actual) ||
        !Predicate.isString(expected) ||
        !actual.some(
          (tag) => Predicate.isString(tag) && tag.toLowerCase() === expected.toLowerCase(),
        )
      );
  }
};

export interface ConditionEvaluation {
  readonly fact: string;
  readonly operator: Condition["operator"];
  readonly actual: unknown;
  readonly passed: boolean;
}

export interface ConditionsEvaluation {
  readonly matched: boolean;
  readonly results: ReadonlyArray<ConditionEvaluation>;
}

/** Evaluate all conditions (logical AND) with per-condition trace for previews and tests. */
export const evaluateConditions = <F extends Readonly<Record<string, unknown>>>(
  conditions: ReadonlyArray<Condition>,
  facts: F,
): ConditionsEvaluation => {
  const results = conditions.map((condition) => ({
    fact: condition.fact,
    operator: condition.operator,
    actual: resolvePath(facts, condition.fact) ?? null,
    passed: evaluateCondition(condition, facts),
  }));
  return {
    matched: results.every((result) => result.passed),
    results,
  };
};

/** Interpolate `{{path}}` placeholders in a template string against a fact bag. */
export const renderTemplate = <F extends Readonly<Record<string, unknown>>>(
  template: string,
  facts: F,
): string =>
  template.replaceAll(/\{\{\s*(?<path>[a-zA-Z0-9_.-]+)\s*\}\}/gu, (_, path: string) => {
    const value = resolvePath(facts, path);
    if (value === undefined || value === null) return "";
    if (Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)) {
      return String(value);
    }
    return JSON.stringify(value);
  });

/** Validate structural coherence of an `AutomationSpec`; returns violation codes (empty when valid). */
export const validateSpec = (spec: AutomationSpec): ReadonlyArray<string> => {
  const violations: Array<string> = [];
  if (spec.kind === "event" && spec.trigger.type !== "event") {
    violations.push("kind_trigger_mismatch");
  }
  if (spec.kind === "schedule" && spec.trigger.type !== "schedule") {
    violations.push("kind_trigger_mismatch");
  }
  if (spec.trigger.type === "schedule") {
    const windowMs = parseDurationMs(spec.trigger.subjects.publishedWithin);
    if (windowMs === null || windowMs < 60_000 || windowMs > 90 * 86_400_000) {
      violations.push("invalid_published_within");
    }
  }
  for (const step of spec.steps) {
    if (step.type === "webhook.call") {
      if (!step.url.startsWith("https://")) {
        violations.push("webhook_url_must_be_https");
      }
    }
    if (step.type === "notify.send" && step.channel === "webhook") {
      if (!step.target.startsWith("https://")) {
        violations.push("notify_webhook_must_be_https");
      }
    }
    if (step.type === "approval.request" && step.expiresIn !== undefined) {
      const ms = parseDurationMs(step.expiresIn);
      if (ms === null || ms < 60_000 || ms > 30 * 86_400_000) {
        violations.push("invalid_approval_expires_in");
      }
    }
  }
  return [...new Set(violations)];
};

/** Synthetic, PII-free sample facts for testing or previewing an event or scheduled automation. */
export const sampleFactsForEvent = (event: EventTriggerName) => {
  switch (event) {
    case "post.failed":
      return {
        post: {
          id: "post-sample-1",
          platform: "instagram",
          socialAccountId: "sa-sample-1",
          reason: "tokenExpired",
          round: 1,
        },
      };
    case "post.published":
      return {
        post: {
          id: "post-sample-1",
          platform: "linkedin",
          socialAccountId: "sa-sample-1",
          permalink: "https://example.invalid/posts/sample-1",
          round: 1,
        },
      };
    case "social_account.reconnect_needed":
      return {
        social_account: {
          id: "sa-sample-1",
          platform: "instagram",
        },
      };
    case "comment.received":
      return {
        comment: {
          id: "comment-sample-1",
          threadId: "thread-sample-1",
          postId: "post-sample-1",
          socialAccountId: "sa-sample-1",
        },
      };
    case "message.received":
      return {
        message: {
          id: "msg-sample-1",
          conversationId: "conv-sample-1",
          socialAccountId: "sa-sample-1",
        },
      };
    case "review.received":
      return {
        review: {
          id: "review-sample-1",
          threadId: "review-sample-1",
          socialAccountId: "sa-sample-1",
        },
      };
    case "boost.budget_reached":
      return {
        boost: {
          id: "boost-sample-1",
          postId: "post-sample-1",
          adAccountId: "ad-sample-1",
          committed: 5000,
          currency: "USD",
        },
      };
  }
};

/** Synthetic sample post metrics for testing or previewing a scheduled post-check automation. */
export const sampleFactsForScheduledPost = () => ({
  post: {
    id: "post-sample-1",
    platform: "instagram",
    socialAccountId: "sa-sample-1",
  },
  metrics: {
    likes: 250,
    comments: 34,
    shares: 19,
    impressions: 6400,
    reach: 5100,
    engagementRate: 5.9,
  },
});

/** Simulate an automation against a fact bag without executing side effects. */
export const simulateAutomation = <F extends Readonly<Record<string, unknown>>>(
  spec: AutomationSpec,
  facts: F,
) => {
  const triggerConditions = spec.trigger.filter ?? [];
  const ruleConditions = spec.conditions ?? [];
  const allConditions = [...triggerConditions, ...ruleConditions];
  const evaluation = evaluateConditions(allConditions, facts);
  const plannedSteps = evaluation.matched
    ? spec.steps.map((step, index) => {
        switch (step.type) {
          case "notify.send":
            return {
              stepIndex: index,
              type: step.type,
              channel: step.channel,
              target: step.target,
              renderedMessage: renderTemplate(step.message, facts),
              ...(step.title === undefined
                ? {}
                : { renderedTitle: renderTemplate(step.title, facts) }),
            };
          case "webhook.call":
            return {
              stepIndex: index,
              type: step.type,
              url: step.url,
              method: step.method ?? "POST",
            };
          case "ads.boost_post":
            return {
              stepIndex: index,
              type: step.type,
              adAccountId: step.adAccountId,
              budgetAmount: step.budgetAmount,
              budgetKind: step.budgetKind,
              currency: step.currency,
              durationDays: step.durationDays,
            };
          case "enroll_sequence":
            return {
              stepIndex: index,
              type: step.type,
              sequenceId: step.sequenceId,
            };
          case "approval.request":
            return {
              stepIndex: index,
              type: step.type,
              renderedTitle: renderTemplate(step.title, facts),
              ...(step.summary === undefined
                ? {}
                : { renderedSummary: renderTemplate(step.summary, facts) }),
              expiresIn: step.expiresIn ?? "24h",
            };
        }
      })
    : [];
  return {
    matched: evaluation.matched,
    conditions: evaluation.results,
    plannedSteps,
  };
};
