import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdRuleActivityId, type AdRuleId } from "./AdRule/AdRule.id.ts";
import { AdRuleActivityNotFound, AdRuleActivityNotUndoable } from "./AdRule/AdRule.rejections.ts";
import { type AdRuleSpec, lookbackWindowToDays } from "./AdRule/AdRuleSpec.ts";
import { type AdRuleActivityRow, type AdRuleRow, AdRuleStore } from "./AdRule/AdRuleStore.ts";
import { AutomationId } from "./Automation/Automation.id.ts";
import { initialControls } from "./Controls/Controls.aggregate.ts";
import { evaluateConditions, renderTemplate } from "./Evaluator.ts";
import { InternalApi } from "./InternalApi.api.ts";
import { Actions } from "./Ports/Actions.ts";
import {
  type AdObjectMetrics,
  AdsActions,
  type HistoricalInsightPoint,
} from "./Ports/AdsActions.ts";
import { Metering } from "./Ports/Metering.ts";
import { parseDurationMs, scheduleIntervalMs } from "./RuleSpec.ts";
import { RunId } from "./Run/Run.id.ts";
import { RunStore } from "./Run/RunStore.ts";

export interface ComputedBudget {
  readonly newBudget: number;
  readonly raiseAmount: number;
  readonly raisePercent: number;
}

/** Compute the target budget for a `rebudget` action given the current budget in minor units. */
export const computeNewBudget = (
  currentBudget: number,
  action: AdRuleSpec["action"],
): ComputedBudget => {
  const mode = action.mode ?? "percent";
  const delta = action.delta ?? 0;
  let target =
    mode === "percent"
      ? Math.round(currentBudget * (1 + delta / 100))
      : Math.round(currentBudget + delta);
  if (action.minBudget != null) target = Math.max(action.minBudget, target);
  if (action.maxBudget != null) target = Math.min(action.maxBudget, target);
  target = Math.max(1, target);
  const raiseAmount = Math.max(0, target - currentBudget);
  const raisePercent =
    raiseAmount > 0 && currentBudget > 0
      ? Math.round((raiseAmount / currentBudget) * 10_000) / 100
      : 0;
  return { newBudget: target, raiseAmount, raisePercent };
};

const adFactsOf = (obj: AdObjectMetrics) => ({
  ad: {
    id: obj.objectId,
    adAccountId: obj.adAccountId,
    level: obj.level,
    name: obj.name,
    status: obj.status,
    budgetAmount: obj.budgetAmount,
    currency: obj.currency,
    spend: obj.spend,
    impressions: obj.impressions,
    reach: obj.reach,
    clicks: obj.clicks,
    results: obj.results,
    ctr: obj.ctr,
    cpc: obj.cpc,
    cpa: obj.cpa,
    roas: obj.roas,
  },
});

/** Evaluate a single active ad rule once at `now`, honoring kill switches, daily raise limits, cooldowns, and metering. */
export const evaluateAdRuleOnce = (rule: AdRuleRow, now: DateTime.Utc) =>
  Effect.gen(function* () {
    const adRuleStore = yield* AdRuleStore;
    const runStore = yield* RunStore;
    const adsActions = yield* AdsActions;
    const actions = yield* Actions;
    const metering = yield* Metering;
    const internal = yield* InternalApi.Client;

    const results: Array<AdRuleActivityRow> = [];
    const controls =
      (yield* internal.InternalControls.get(rule.workspaceId, { atLeast: [] }).pipe(
        Effect.orDie,
      )) ?? initialControls;

    // 1. Honor global workspace kill switch, billing allowance pause, and per-ad-account kill switch
    const accountCtrl = controls.adAccounts[rule.adAccountId];
    if (controls.paused || controls.allowancePaused || accountCtrl?.paused === true) {
      return results;
    }

    const lookbackDays = lookbackWindowToDays[rule.spec.lookback];
    const objects = yield* adsActions.listAdObjects({
      workspaceId: rule.workspaceId,
      adAccountId: rule.adAccountId,
      level: rule.spec.level,
      lookbackDays,
    });

    const dayUtc = DateTime.formatIsoDateUtc(now);
    const cooldownMs =
      rule.spec.cooldown === undefined ? 0 : (parseDurationMs(rule.spec.cooldown) ?? 0);
    const maxChangesPerDay = rule.spec.maxChangesPerDay ?? Number.POSITIVE_INFINITY;
    const dailyRaiseLimitPercent =
      accountCtrl !== undefined
        ? accountCtrl.dailyRaiseLimitPercent
        : controls.defaultDailyRaiseLimitPercent;
    const dailyRaiseLimitAmount = accountCtrl?.dailyRaiseLimitAmount ?? null;

    let appliedToday = yield* runStore.countActionsOnDay({
      workspaceId: rule.workspaceId,
      automationId: AutomationId.make(rule.ruleId),
      dayUtc,
    });
    const dailyRaises = yield* adRuleStore.sumDailyRaises({
      workspaceId: rule.workspaceId,
      adAccountId: rule.adAccountId,
      dayUtc,
    });
    let cumulativeRaiseAmount = dailyRaises.totalAmount;
    let cumulativeRaisePercent = dailyRaises.totalPercent;

    for (const obj of objects) {
      const facts = adFactsOf(obj);
      const { matched } = evaluateConditions(rule.spec.filter ?? [], facts);
      yield* runStore.recordCheck({
        checkId: `chk:${rule.ruleId}:${obj.objectId}:${DateTime.toEpochMillis(now)}`,
        workspaceId: rule.workspaceId,
        automationId: AutomationId.make(rule.ruleId),
        subjectId: obj.objectId,
        matched,
        reason: matched ? null : "filter_not_matched",
        checkedAt: now,
      });
      if (!matched) continue;

      // Cooldown check per ad object
      if (cooldownMs > 0) {
        const lastCd = yield* runStore.lastCooldownAt({
          automationId: AutomationId.make(rule.ruleId),
          subjectKey: `ad:${obj.objectId}`,
        });
        if (
          lastCd !== null &&
          DateTime.toEpochMillis(now) - DateTime.toEpochMillis(lastCd) < cooldownMs
        ) {
          continue;
        }
      }

      // maxChangesPerDay cap
      if (appliedToday >= maxChangesPerDay) {
        const blocked: AdRuleActivityRow = {
          activityId: AdRuleActivityId.make(
            `adact:${rule.ruleId}:${obj.objectId}:${DateTime.toEpochMillis(now)}`,
          ),
          workspaceId: rule.workspaceId,
          ruleId: rule.ruleId,
          adAccountId: rule.adAccountId,
          objectId: obj.objectId,
          level: rule.spec.level,
          action: rule.spec.action.type,
          status: "blocked",
          previousState: null,
          appliedState: null,
          budgetRaiseAmount: 0,
          budgetRaisePercent: 0,
          reason: "max_changes_per_day_reached",
          executedAt: now,
          undoneAt: null,
        };
        yield* adRuleStore.putActivity(blocked);
        results.push(blocked);
        continue;
      }

      const activityId = AdRuleActivityId.make(
        `adact:${rule.ruleId}:${obj.objectId}:${DateTime.toEpochMillis(now)}`,
      );

      // Idempotent automationRuns metering
      const claim = yield* metering.claimRun({
        workspaceId: rule.workspaceId,
        runId: RunId.make(`adrule:${activityId}`),
        at: now,
      });
      if (claim._tag === "Paused") {
        yield* internal
          .SetAllowancePause(
            { workspaceId: rule.workspaceId, paused: true, reason: claim.reason },
            {
              commandId: `pause-allowance:${rule.workspaceId}:${activityId}`,
              consistency: "strong",
            },
          )
          .pipe(Effect.orDie);
        break;
      }

      if (rule.spec.action.type === "alert") {
        const message = renderTemplate(rule.spec.action.message ?? "Ad rule triggered", facts);
        const sent = yield* actions
          .sendNotification({
            workspaceId: rule.workspaceId,
            automationId: rule.ruleId,
            runId: activityId,
            channel: rule.spec.action.channel ?? "email",
            target: rule.spec.action.target ?? "",
            title: rule.spec.name,
            message,
          })
          .pipe(
            Effect.as({ ok: true as const }),
            Effect.catchTag("ActionFailed", (err) =>
              Effect.succeed({ ok: false as const, code: err.code }),
            ),
          );
        const row: AdRuleActivityRow = {
          activityId,
          workspaceId: rule.workspaceId,
          ruleId: rule.ruleId,
          adAccountId: rule.adAccountId,
          objectId: obj.objectId,
          level: rule.spec.level,
          action: "alert",
          status: sent.ok ? "applied" : "failed",
          previousState: null,
          appliedState: null,
          budgetRaiseAmount: 0,
          budgetRaisePercent: 0,
          reason: sent.ok ? null : sent.code,
          executedAt: now,
          undoneAt: null,
        };
        yield* adRuleStore.putActivity(row);
        if (sent.ok) {
          appliedToday += 1;
          yield* runStore.recordAction({
            actionId: activityId,
            workspaceId: rule.workspaceId,
            automationId: AutomationId.make(rule.ruleId),
            runId: RunId.make(`adrule:${activityId}`),
            stepType: "ad_rule.alert",
            subjectId: obj.objectId,
            status: "succeeded",
            errorCode: null,
            executedAt: now,
          });
          if (cooldownMs > 0) {
            yield* runStore.markCooldown({
              workspaceId: rule.workspaceId,
              automationId: AutomationId.make(rule.ruleId),
              subjectKey: `ad:${obj.objectId}`,
              at: now,
            });
          }
        }
        results.push(row);
        continue;
      }

      // Compute rebudget target & enforce dailyRaiseLimit
      let newBudgetAmount: number | undefined = undefined;
      let raiseAmount = 0;
      let raisePercent = 0;
      if (rule.spec.action.type === "rebudget") {
        const currentBudget = obj.budgetAmount ?? 1000;
        const computed = computeNewBudget(currentBudget, rule.spec.action);
        newBudgetAmount = computed.newBudget;
        raiseAmount = computed.raiseAmount;
        raisePercent = computed.raisePercent;

        const exceedsPercent =
          dailyRaiseLimitPercent !== null &&
          raisePercent > 0 &&
          cumulativeRaisePercent + raisePercent > dailyRaiseLimitPercent;
        const exceedsAmount =
          dailyRaiseLimitAmount !== null &&
          raiseAmount > 0 &&
          cumulativeRaiseAmount + raiseAmount > dailyRaiseLimitAmount;

        if (exceedsPercent || exceedsAmount) {
          const blocked: AdRuleActivityRow = {
            activityId,
            workspaceId: rule.workspaceId,
            ruleId: rule.ruleId,
            adAccountId: rule.adAccountId,
            objectId: obj.objectId,
            level: rule.spec.level,
            action: "rebudget",
            status: "blocked",
            previousState: null,
            appliedState: null,
            budgetRaiseAmount: 0,
            budgetRaisePercent: 0,
            reason: "daily_raise_limit_exceeded",
            executedAt: now,
            undoneAt: null,
          };
          yield* adRuleStore.putActivity(blocked);
          results.push(blocked);
          continue;
        }
      }

      const applied = yield* adsActions
        .applyAdRuleAction({
          workspaceId: rule.workspaceId,
          adAccountId: rule.adAccountId,
          objectId: obj.objectId,
          level: rule.spec.level,
          action: rule.spec.action.type,
          ...(newBudgetAmount === undefined ? {} : { newBudgetAmount }),
          currency: obj.currency,
          idempotencyKey: activityId,
        })
        .pipe(
          Effect.map((ok) => ({ ok: true as const, ...ok })),
          Effect.catchTag("AdsActionFailed", (err) =>
            Effect.succeed({ ok: false as const, code: err.code }),
          ),
        );

      const row: AdRuleActivityRow = {
        activityId,
        workspaceId: rule.workspaceId,
        ruleId: rule.ruleId,
        adAccountId: rule.adAccountId,
        objectId: obj.objectId,
        level: rule.spec.level,
        action: rule.spec.action.type,
        status: applied.ok ? "applied" : "failed",
        previousState: applied.ok ? applied.previousState : null,
        appliedState: applied.ok ? applied.appliedState : null,
        budgetRaiseAmount: applied.ok ? raiseAmount : 0,
        budgetRaisePercent: applied.ok ? raisePercent : 0,
        reason: applied.ok ? null : applied.code,
        executedAt: now,
        undoneAt: null,
      };
      yield* adRuleStore.putActivity(row);
      if (applied.ok) {
        appliedToday += 1;
        cumulativeRaiseAmount += raiseAmount;
        cumulativeRaisePercent += raisePercent;
        yield* runStore.recordAction({
          actionId: activityId,
          workspaceId: rule.workspaceId,
          automationId: AutomationId.make(rule.ruleId),
          runId: RunId.make(`adrule:${activityId}`),
          stepType: `ad_rule.${rule.spec.action.type}`,
          subjectId: obj.objectId,
          status: "succeeded",
          errorCode: null,
          executedAt: now,
        });
        if (cooldownMs > 0) {
          yield* runStore.markCooldown({
            workspaceId: rule.workspaceId,
            automationId: AutomationId.make(rule.ruleId),
            subjectKey: `ad:${obj.objectId}`,
            at: now,
          });
        }
      }
      results.push(row);
    }

    return results;
  });

/** Cron entrypoint evaluating all active due automated ad rules. */
export const runDueAdRules = (now: DateTime.Utc) =>
  Effect.gen(function* () {
    const adRuleStore = yield* AdRuleStore;
    const runStore = yield* RunStore;
    const active = yield* adRuleStore.listActiveRules;
    const out: Array<AdRuleActivityRow> = [];

    for (const rule of active) {
      const intervalMs = scheduleIntervalMs[rule.spec.every];
      const lastTick = yield* runStore.lastScheduleTickAt(AutomationId.make(rule.ruleId));
      if (
        lastTick !== null &&
        DateTime.toEpochMillis(now) - DateTime.toEpochMillis(lastTick) < intervalMs
      ) {
        continue;
      }
      yield* runStore.markScheduleTick({
        workspaceId: rule.workspaceId,
        automationId: AutomationId.make(rule.ruleId),
        at: now,
      });
      const rows = yield* evaluateAdRuleOnce(rule, now);
      out.push(...rows);
    }

    return out;
  });

/** Undo a previously applied ad rule mutation (`pause`/`resume`/`rebudget`), restoring `previousState`. */
export const undoAdRuleActivity = (args: {
  readonly workspaceId: WorkspaceId;
  readonly activityId: AdRuleActivityId;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const adRuleStore = yield* AdRuleStore;
    const adsActions = yield* AdsActions;

    const activity = yield* adRuleStore.getActivity(args.activityId);
    if (activity === null || activity.workspaceId !== args.workspaceId) {
      return yield* AdRuleActivityNotFound.make({ activityId: args.activityId });
    }
    if (activity.status === "undone") {
      return yield* AdRuleActivityNotUndoable.make({
        activityId: args.activityId,
        reason: "already_undone",
      });
    }
    if (activity.status !== "applied" || activity.previousState === null) {
      return yield* AdRuleActivityNotUndoable.make({
        activityId: args.activityId,
        reason: `not_reversible:${activity.action}:${activity.status}`,
      });
    }

    yield* adsActions
      .undoAdRuleAction({
        workspaceId: activity.workspaceId,
        adAccountId: activity.adAccountId,
        objectId: activity.objectId,
        level: activity.level,
        previousState: activity.previousState,
        idempotencyKey: `undo:${activity.activityId}`,
      })
      .pipe(
        Effect.mapError((err) =>
          AdRuleActivityNotUndoable.make({
            activityId: args.activityId,
            reason: `undo_failed:${err.code}`,
          }),
        ),
      );

    const updated: AdRuleActivityRow = {
      ...activity,
      status: "undone",
      undoneAt: args.now,
    };
    yield* adRuleStore.putActivity(updated);

    return updated;
  });

/** One simulated match event produced by a historical backtest replay. */
export interface BacktestMatchEvent {
  readonly day: string;
  readonly objectId: string;
  readonly objectName: string;
  readonly action: string;
  readonly wouldApply: boolean;
  readonly blockedReason: string | null;
  readonly spend: number;
  readonly previousBudget: number | null;
  readonly proposedBudget: number | null;
}

/** Dry-run backtest report over 30-90 days of historical insights (zero ad account mutations). */
export interface BacktestReport {
  readonly days: number;
  readonly adAccountId: string;
  readonly level: AdRuleSpec["level"];
  readonly objectsEvaluated: number;
  readonly daysEvaluated: number;
  readonly matchedCount: number;
  readonly wouldActCount: number;
  readonly blockedCount: number;
  readonly estimatedSpendAffected: number;
  readonly events: ReadonlyArray<BacktestMatchEvent>;
}

/**
 * Pure dry-run backtest over historical 30-90 day insights via `AdsActions.getHistoricalInsights`.
 * NEVER calls `applyAdRuleAction`, `boostPost`, or `undoAdRuleAction` (zero ad account mutations).
 */
export const backtestAdRule = (args: {
  readonly workspaceId: WorkspaceId;
  readonly spec: AdRuleSpec;
  readonly days: number;
  readonly dailyRaiseLimitPercent?: number | null;
  readonly dailyRaiseLimitAmount?: number | null;
}) =>
  Effect.gen(function* () {
    const adsActions = yield* AdsActions;
    const clampedDays = Math.min(90, Math.max(30, Math.round(args.days)));
    const rawPoints = yield* adsActions.getHistoricalInsights({
      workspaceId: args.workspaceId,
      adAccountId: args.spec.adAccountId,
      level: args.spec.level,
      days: clampedDays,
    });

    // Group points by objectId, sorted chronologically by day
    const byObject = new Map<string, Array<HistoricalInsightPoint>>();
    const distinctDays = new Set<string>();
    for (const pt of rawPoints) {
      distinctDays.add(pt.day);
      const list = byObject.get(pt.objectId) ?? [];
      list.push(pt);
      byObject.set(pt.objectId, list);
    }

    const sortedDays = [...distinctDays].toSorted();
    const lookbackDays = lookbackWindowToDays[args.spec.lookback];
    const cooldownDays =
      args.spec.cooldown === undefined
        ? 0
        : Math.max(0, Math.ceil((parseDurationMs(args.spec.cooldown) ?? 0) / (24 * 60 * 60_000)));
    const maxChangesPerDay = args.spec.maxChangesPerDay ?? Number.POSITIVE_INFINITY;

    const lastActedDayIndex = new Map<string, number>();
    const simulatedBudget = new Map<string, number | null>();
    const events: Array<BacktestMatchEvent> = [];
    let matchedCount = 0;
    let wouldActCount = 0;
    let blockedCount = 0;
    let estimatedSpendAffected = 0;

    for (let dayIdx = 0; dayIdx < sortedDays.length; dayIdx += 1) {
      const day = sortedDays[dayIdx]!;
      const windowStartIdx = Math.max(0, dayIdx - lookbackDays + 1);
      const windowDays = new Set(sortedDays.slice(windowStartIdx, dayIdx + 1));

      let changesOnDay = 0;
      let raiseAmountOnDay = 0;
      let raisePercentOnDay = 0;

      for (const [objectId, pts] of byObject) {
        const windowPts = pts.filter((p) => windowDays.has(p.day));
        if (windowPts.length === 0) continue;

        let spend = 0;
        let impressions = 0;
        let reach = 0;
        let clicks = 0;
        let results = 0;
        let latestName = objectId;
        let latestBudget: number | null = simulatedBudget.get(objectId) ?? null;

        for (const p of windowPts) {
          spend += p.spend;
          impressions += p.impressions;
          reach += p.reach;
          clicks += p.clicks;
          results += p.results;
          latestName = p.name;
          if (latestBudget === null && p.budgetAmount !== null) {
            latestBudget = p.budgetAmount;
          }
        }

        const metrics: AdObjectMetrics = {
          adAccountId: args.spec.adAccountId,
          objectId,
          level: args.spec.level,
          name: latestName,
          status: "active",
          budgetAmount: latestBudget,
          currency: "USD",
          spend,
          impressions,
          reach,
          clicks,
          results,
          ctr: impressions > 0 ? Math.round((clicks / impressions) * 10_000) / 100 : 0,
          cpc: clicks > 0 ? Math.round(spend / clicks) : 0,
          cpa: results > 0 ? Math.round(spend / results) : 0,
          roas: spend > 0 ? Math.round((results / (spend / 100)) * 100) / 100 : 0,
        };

        if (!evaluateConditions(args.spec.filter ?? [], adFactsOf(metrics)).matched) continue;
        matchedCount += 1;

        const prevIdx = lastActedDayIndex.get(objectId);
        if (cooldownDays > 0 && prevIdx !== undefined && dayIdx - prevIdx < cooldownDays) {
          continue;
        }

        let blockedReason: string | null = null;
        let proposedBudget: number | null = latestBudget;
        let raiseAmount = 0;
        let raisePercent = 0;

        if (changesOnDay >= maxChangesPerDay) {
          blockedReason = "max_changes_per_day_reached";
        } else if (args.spec.action.type === "rebudget") {
          const base = latestBudget ?? 1000;
          const computed = computeNewBudget(base, args.spec.action);
          proposedBudget = computed.newBudget;
          raiseAmount = computed.raiseAmount;
          raisePercent = computed.raisePercent;
          if (
            args.dailyRaiseLimitPercent != null &&
            raisePercent > 0 &&
            raisePercentOnDay + raisePercent > args.dailyRaiseLimitPercent
          ) {
            blockedReason = "daily_raise_limit_exceeded";
          } else if (
            args.dailyRaiseLimitAmount != null &&
            raiseAmount > 0 &&
            raiseAmountOnDay + raiseAmount > args.dailyRaiseLimitAmount
          ) {
            blockedReason = "daily_raise_limit_exceeded";
          }
        }

        const wouldApply = blockedReason === null;
        if (wouldApply) {
          wouldActCount += 1;
          changesOnDay += 1;
          raiseAmountOnDay += raiseAmount;
          raisePercentOnDay += raisePercent;
          estimatedSpendAffected += spend;
          lastActedDayIndex.set(objectId, dayIdx);
          if (args.spec.action.type === "rebudget") {
            simulatedBudget.set(objectId, proposedBudget);
          }
        } else {
          blockedCount += 1;
        }

        events.push({
          day,
          objectId,
          objectName: latestName,
          action: args.spec.action.type,
          wouldApply,
          blockedReason,
          spend,
          previousBudget: latestBudget,
          proposedBudget,
        });
      }
    }

    return {
      days: clampedDays,
      adAccountId: args.spec.adAccountId,
      level: args.spec.level,
      objectsEvaluated: byObject.size,
      daysEvaluated: sortedDays.length,
      matchedCount,
      wouldActCount,
      blockedCount,
      estimatedSpendAffected,
      events,
    } satisfies BacktestReport;
  });

export type { AdRuleId };
