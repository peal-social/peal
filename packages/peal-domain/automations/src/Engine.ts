import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ApprovalId } from "./Approval/Approval.id.ts";
import { type ApprovalRow, ApprovalStore } from "./Approval/ApprovalStore.ts";
import type { AutomationId } from "./Automation/Automation.id.ts";
import { AutomationIndex, type AutomationRow } from "./Automation/AutomationIndex.ts";
import { type ControlsState, initialControls } from "./Controls/Controls.aggregate.ts";
import {
  evaluateConditions,
  type FactRecord,
  isFactRecord,
  renderTemplate,
  resolvePath,
} from "./Evaluator.ts";
import { InternalApi } from "./InternalApi.api.ts";
import { Actions } from "./Ports/Actions.ts";
import { AdsActions } from "./Ports/AdsActions.ts";
import { ApprovalsPort } from "./Ports/Approvals.ts";
import { Metering } from "./Ports/Metering.ts";
import { Triggers } from "./Ports/Triggers.ts";
import {
  type AutomationSpec,
  type AutomationStep,
  maxStepsPerRun,
  parseDurationMs,
  scheduleIntervalMs,
} from "./RuleSpec.ts";
import { eventRunId, type RunId, scheduleRunId } from "./Run/Run.id.ts";
import { RunStore } from "./Run/RunStore.ts";
import type { RunStatus, StepOutcome } from "./Run/StartRun.command.ts";
import { SequenceId } from "./Sequence/Sequence.id.ts";
import { enrollContactFromAutomation, handleInboundReplyForSequences } from "./SequenceEngine.ts";

/** Inbound domain event envelope forwarded from Peal Announcements. */
export interface IncomingAutomationEvent {
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly type: string;
  readonly occurredAt: DateTime.Utc;
  readonly resourceId: string;
  readonly facts: FactRecord;
  /** True when the originating action was emitted by an automation (loop guard). */
  readonly automated?: boolean;
}

/** Result of executing one automation against a trigger + fact bag. */
export interface RunExecutionResult {
  readonly runId: RunId;
  readonly automationId: AutomationId;
  readonly status:
    | RunStatus
    | "duplicate"
    | "skipped_cooldown"
    | "skipped_daily_cap"
    | "skipped_kill_switch";
  readonly steps: ReadonlyArray<StepOutcome>;
  readonly errorCode: string | null;
}

interface StepExecutionResult {
  readonly outcome: StepOutcome;
  readonly error: string | null;
  readonly waitingApproval: boolean;
}

const executeApprovalRequestStep = <F extends Readonly<Record<string, unknown>>>(args: {
  readonly workspaceId: WorkspaceId;
  readonly automationId: AutomationId;
  readonly runId: RunId;
  readonly step: Extract<AutomationStep, { readonly type: "approval.request" }>;
  readonly index: number;
  readonly remainingSteps: ReadonlyArray<AutomationStep>;
  readonly priorOutcomes: ReadonlyArray<StepOutcome>;
  readonly facts: F;
  readonly subjectId: string | null;
  readonly now?: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const approvalStore = yield* ApprovalStore;
    const approvalsPort = yield* ApprovalsPort;
    const runStore = yield* RunStore;
    const internal = yield* InternalApi.Client;

    const now = args.now ?? (yield* DateTime.now);
    const expiresMs = parseDurationMs(args.step.expiresIn ?? "24h") ?? 24 * 60 * 60_000;
    const expiresAt = DateTime.add(now, { milliseconds: expiresMs });
    const approvalId = ApprovalId.make(`appr:${args.runId}:${args.index}`);
    const renderedTitle = renderTemplate(args.step.title, args.facts);
    const renderedSummary =
      args.step.summary === undefined ? null : renderTemplate(args.step.summary, args.facts);
    const nextActionType = args.remainingSteps[0]?.type ?? "approval.request";

    const outcome: StepOutcome = {
      stepIndex: args.index,
      stepType: args.step.type,
      status: "waiting_approval",
      actionId: approvalId,
      errorCode: null,
    };
    // Persist waiting_approval + priorSteps to RunStore BEFORE RequestApproval/notify so a
    // fast approve racing immediately after RequestApproval always sees waiting_approval.
    const currentRun = yield* runStore.getRun(args.runId);
    if (currentRun !== null) {
      yield* runStore.putRun({
        ...currentRun,
        status: "waiting_approval",
        steps: [...args.priorOutcomes, outcome],
        errorCode: null,
        finishedAt: null,
      });
    }
    yield* approvalStore.insertApprovalIfAbsent({
      approvalId,
      workspaceId: args.workspaceId,
      automationId: args.automationId,
      runId: args.runId,
      stepIndex: args.index,
      actionType: nextActionType,
      title: renderedTitle,
      summary: renderedSummary,
      status: "pending",
      decidedBy: null,
      decisionReason: null,
      remainingSteps: args.remainingSteps,
      facts: args.facts,
      subjectId: args.subjectId,
      expiresAt,
      decidedAt: null,
      createdAt: now,
    });
    yield* internal
      .RequestApproval(
        {
          approvalId,
          workspaceId: args.workspaceId,
          automationId: args.automationId,
          runId: args.runId,
          stepIndex: args.index,
          actionType: nextActionType,
          title: renderedTitle,
          expiresAt,
        },
        { commandId: `req-appr:${approvalId}`, consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* approvalsPort.notify({
      workspaceId: args.workspaceId,
      automationId: args.automationId,
      approvalId,
      actionType: nextActionType,
      status: "pending",
      expiresAt,
    });

    return { outcome, error: null, waitingApproval: true } satisfies StepExecutionResult;
  });

/** Execute steps of an automation spec against facts, enforcing kill switches and loop bounds. */
export const runAutomationSteps = <F extends Readonly<Record<string, unknown>>>(args: {
  readonly workspaceId: WorkspaceId;
  readonly automationId: AutomationId;
  readonly runId: RunId;
  readonly spec: AutomationSpec;
  readonly facts: F;
  readonly subjectId: string | null;
  readonly controls: ControlsState;
  readonly steps?: ReadonlyArray<AutomationStep>;
  readonly priorSteps?: ReadonlyArray<StepOutcome>;
  readonly stepOffset?: number;
  readonly now?: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const actions = yield* Actions;
    const adsActions = yield* AdsActions;
    const outcomes: Array<StepOutcome> = [];
    let firstError: string | null = null;
    let waitingApproval = false;
    const stepOffset = args.stepOffset ?? 0;
    const steps = (args.steps ?? args.spec.steps).slice(0, maxStepsPerRun);

    for (let i = 0; i < steps.length; i += 1) {
      const index = stepOffset + i;
      const step = steps[i];
      if (step === undefined) continue;
      const actionId = `${args.runId}:step:${index}`;

      const result = yield* Match.value(step).pipe(
        Match.discriminatorsExhaustive("type")({
          "notify.send": (s) => {
            const message = renderTemplate(s.message, args.facts);
            const title = s.title === undefined ? undefined : renderTemplate(s.title, args.facts);
            return actions
              .sendNotification({
                workspaceId: args.workspaceId,
                automationId: args.automationId,
                runId: args.runId,
                channel: s.channel,
                target: s.target,
                message,
                ...(title === undefined ? {} : { title }),
              })
              .pipe(
                Effect.as<StepExecutionResult>({
                  outcome: {
                    stepIndex: index,
                    stepType: s.type,
                    status: "succeeded",
                    actionId,
                    errorCode: null,
                  },
                  error: null,
                  waitingApproval: false,
                }),
                Effect.catchTag("ActionFailed", (err) =>
                  Effect.succeed<StepExecutionResult>({
                    outcome: {
                      stepIndex: index,
                      stepType: s.type,
                      status: "failed",
                      actionId,
                      errorCode: err.code,
                    },
                    error: err.code,
                    waitingApproval: false,
                  }),
                ),
              );
          },
          "webhook.call": (s) =>
            actions
              .callWebhook({
                workspaceId: args.workspaceId,
                automationId: args.automationId,
                runId: args.runId,
                url: s.url,
                method: s.method ?? "POST",
                ...(s.headers === undefined ? {} : { headers: s.headers }),
                ...(isFactRecord(s.body) ? { body: s.body } : {}),
              })
              .pipe(
                Effect.as<StepExecutionResult>({
                  outcome: {
                    stepIndex: index,
                    stepType: s.type,
                    status: "succeeded",
                    actionId,
                    errorCode: null,
                  },
                  error: null,
                  waitingApproval: false,
                }),
                Effect.catchTag("ActionFailed", (err) =>
                  Effect.succeed<StepExecutionResult>({
                    outcome: {
                      stepIndex: index,
                      stepType: s.type,
                      status: "failed",
                      actionId,
                      errorCode: err.code,
                    },
                    error: err.code,
                    waitingApproval: false,
                  }),
                ),
              ),
          "ads.boost_post": (s) => {
            const adControl = args.controls.adAccounts[s.adAccountId];
            if (adControl?.paused === true) {
              return Effect.succeed<StepExecutionResult>({
                outcome: {
                  stepIndex: index,
                  stepType: s.type,
                  status: "skipped",
                  actionId,
                  errorCode: "ad_account_paused",
                },
                error: "ad_account_paused",
                waitingApproval: false,
              });
            }
            const postFacts = args.facts["post"];
            const postIdFromFacts = isFactRecord(postFacts) ? postFacts["id"] : undefined;
            const postId =
              args.subjectId ?? (Predicate.isString(postIdFromFacts) ? postIdFromFacts : null);
            if (postId === null) {
              return Effect.succeed<StepExecutionResult>({
                outcome: {
                  stepIndex: index,
                  stepType: s.type,
                  status: "failed",
                  actionId,
                  errorCode: "missing_post_id",
                },
                error: "missing_post_id",
                waitingApproval: false,
              });
            }
            return adsActions
              .boostPost({
                workspaceId: args.workspaceId,
                adAccountId: s.adAccountId,
                postId,
                budgetAmount: s.budgetAmount,
                budgetKind: s.budgetKind,
                currency: s.currency,
                durationDays: s.durationDays,
                idempotencyKey: actionId,
              })
              .pipe(
                Effect.as<StepExecutionResult>({
                  outcome: {
                    stepIndex: index,
                    stepType: s.type,
                    status: "succeeded",
                    actionId,
                    errorCode: null,
                  },
                  error: null,
                  waitingApproval: false,
                }),
                Effect.catchTag("AdsActionFailed", (err) =>
                  Effect.succeed<StepExecutionResult>({
                    outcome: {
                      stepIndex: index,
                      stepType: s.type,
                      status: "failed",
                      actionId,
                      errorCode: err.code,
                    },
                    error: err.code,
                    waitingApproval: false,
                  }),
                ),
              );
          },
          enroll_sequence: (s) => {
            const contactFromPath =
              s.contactIdPath !== undefined
                ? resolvePath(args.facts, s.contactIdPath)
                : (resolvePath(args.facts, "contact.id") ??
                  resolvePath(args.facts, "message.conversationId") ??
                  args.subjectId);
            const contactId =
              Predicate.isString(contactFromPath) && contactFromPath.length > 0
                ? contactFromPath
                : null;
            if (contactId === null) {
              return Effect.succeed<StepExecutionResult>({
                outcome: {
                  stepIndex: index,
                  stepType: s.type,
                  status: "failed",
                  actionId,
                  errorCode: "missing_contact_id",
                },
                error: "missing_contact_id",
                waitingApproval: false,
              });
            }
            return DateTime.now.pipe(
              Effect.flatMap((now) =>
                enrollContactFromAutomation({
                  workspaceId: args.workspaceId,
                  sequenceId: SequenceId.make(s.sequenceId),
                  contactId,
                  now,
                }),
              ),
              Effect.map((enrolled): StepExecutionResult =>
                enrolled.enrolled
                  ? {
                      outcome: {
                        stepIndex: index,
                        stepType: s.type,
                        status: "succeeded",
                        actionId,
                        errorCode: null,
                      },
                      error: null,
                      waitingApproval: false,
                    }
                  : {
                      outcome: {
                        stepIndex: index,
                        stepType: s.type,
                        status: "failed",
                        actionId,
                        errorCode: enrolled.reason,
                      },
                      error: enrolled.reason,
                      waitingApproval: false,
                    },
              ),
            );
          },
          "approval.request": (s) =>
            executeApprovalRequestStep({
              workspaceId: args.workspaceId,
              automationId: args.automationId,
              runId: args.runId,
              step: s,
              index,
              remainingSteps: steps.slice(i + 1),
              priorOutcomes: [...(args.priorSteps ?? []), ...outcomes],
              facts: args.facts,
              subjectId: args.subjectId,
              ...(args.now === undefined ? {} : { now: args.now }),
            }),
        }),
      );
      outcomes.push(result.outcome);
      if (result.error !== null) firstError ??= result.error;
      if (result.waitingApproval) {
        waitingApproval = true;
        break;
      }
    }

    let status: RunStatus;
    if (waitingApproval) {
      status = "waiting_approval";
    } else if (firstError === null) {
      status = "succeeded";
    } else {
      status = "failed";
    }
    return { status, steps: outcomes, errorCode: firstError };
  });

/** Execute a single candidate automation run with full safety guards (kill switches, dedupe, cooldown, daily cap, metering). */
const executeCandidate = <F extends Readonly<Record<string, unknown>>>(args: {
  readonly row: AutomationRow;
  readonly spec: AutomationSpec;
  readonly runId: RunId;
  readonly triggerType: string;
  readonly eventId: string | null;
  readonly subjectId: string | null;
  readonly facts: F;
  readonly now: DateTime.Utc;
  readonly controls: ControlsState;
}) =>
  Effect.gen(function* () {
    const internal = yield* InternalApi.Client;
    const store = yield* RunStore;
    const metering = yield* Metering;

    if (args.controls.paused) {
      yield* store.recordCheck({
        checkId: `chk:${args.runId}`,
        workspaceId: args.row.workspaceId,
        automationId: args.row.automationId,
        subjectId: args.subjectId,
        matched: false,
        reason: "workspace_paused",
        checkedAt: args.now,
      });
      return {
        runId: args.runId,
        automationId: args.row.automationId,
        status: "skipped_kill_switch" as const,
        steps: [],
        errorCode: "workspace_paused",
      };
    }

    const allConditions = [...(args.spec.trigger.filter ?? []), ...(args.spec.conditions ?? [])];
    const evaluation = evaluateConditions(allConditions, args.facts);
    yield* store.recordCheck({
      checkId: `chk:${args.runId}`,
      workspaceId: args.row.workspaceId,
      automationId: args.row.automationId,
      subjectId: args.subjectId,
      matched: evaluation.matched,
      reason: evaluation.matched ? null : "conditions_not_met",
      checkedAt: args.now,
    });
    if (!evaluation.matched) {
      return {
        runId: args.runId,
        automationId: args.row.automationId,
        status: "skipped" as const,
        steps: [],
        errorCode: null,
      };
    }

    // Fast-path dedupe before cooldown/daily-cap checks so redelivered events always register as duplicate.
    const existingRun = yield* store.getRun(args.runId);
    if (existingRun !== null) {
      return {
        runId: args.runId,
        automationId: args.row.automationId,
        status: "duplicate" as const,
        steps: [],
        errorCode: null,
      };
    }

    // Cooldown guard per (automationId, subjectKey)
    const cooldownSeconds = args.spec.cooldownSeconds ?? 0;
    const subjectKey = args.subjectId ?? "global";
    if (cooldownSeconds > 0) {
      const last = yield* store.lastCooldownAt({
        automationId: args.row.automationId,
        subjectKey,
      });
      if (
        last !== null &&
        DateTime.toEpochMillis(args.now) - DateTime.toEpochMillis(last) < cooldownSeconds * 1000
      ) {
        return {
          runId: args.runId,
          automationId: args.row.automationId,
          status: "skipped_cooldown" as const,
          steps: [],
          errorCode: "cooldown_active",
        };
      }
    }

    // Daily change cap guard
    const maxPerDay = args.spec.maxChangesPerDay ?? null;
    if (maxPerDay !== null) {
      const dayUtc = DateTime.formatIsoDateUtc(args.now);
      const todayCount = yield* store.countActionsOnDay({
        workspaceId: args.row.workspaceId,
        automationId: args.row.automationId,
        dayUtc,
      });
      if (todayCount >= maxPerDay) {
        return {
          runId: args.runId,
          automationId: args.row.automationId,
          status: "skipped_daily_cap" as const,
          steps: [],
          errorCode: "daily_limit_reached",
        };
      }
    }

    // Deterministic deduplication via Run aggregate
    const started = yield* internal
      .StartRun(
        {
          runId: args.runId,
          workspaceId: args.row.workspaceId,
          automationId: args.row.automationId,
          kind: args.row.kind,
          triggerType: args.triggerType,
          eventId: args.eventId,
          subjectId: args.subjectId,
          metered: true,
        },
        { commandId: `start:${args.runId}` },
      )
      .pipe(Effect.orDie);

    if (started.reply.duplicate) {
      return {
        runId: args.runId,
        automationId: args.row.automationId,
        status: "duplicate" as const,
        steps: [],
        errorCode: null,
      };
    }

    // Record immediately in RunStore so concurrent/rapid redeliveries see the run before projection batch flush.
    yield* store.insertRunIfAbsent({
      runId: args.runId,
      workspaceId: args.row.workspaceId,
      automationId: args.row.automationId,
      kind: args.row.kind,
      triggerType: args.triggerType,
      eventId: args.eventId,
      subjectId: args.subjectId,
      status: "running",
      metered: true,
      steps: [],
      errorCode: null,
      startedAt: args.now,
      finishedAt: null,
    });

    // Idempotent per-run billing metering
    const claimed = yield* metering.claimRun({
      workspaceId: args.row.workspaceId,
      runId: args.runId,
      at: args.now,
    });
    if (claimed._tag === "Paused") {
      yield* internal
        .SetAllowancePause(
          { workspaceId: args.row.workspaceId, paused: true, reason: claimed.reason },
          {
            commandId: `pause-allowance:${args.row.workspaceId}:${args.runId}`,
            consistency: "strong",
          },
        )
        .pipe(Effect.orDie);
      yield* internal
        .FinishRun(
          {
            runId: args.runId,
            workspaceId: args.row.workspaceId,
            status: "paused_allowance",
            steps: [],
            errorCode: claimed.reason,
          },
          { commandId: `finish:${args.runId}` },
        )
        .pipe(Effect.orDie);
      yield* store.putRun({
        runId: args.runId,
        workspaceId: args.row.workspaceId,
        automationId: args.row.automationId,
        kind: args.row.kind,
        triggerType: args.triggerType,
        eventId: args.eventId,
        subjectId: args.subjectId,
        status: "paused_allowance",
        metered: true,
        steps: [],
        errorCode: claimed.reason,
        startedAt: args.now,
        finishedAt: args.now,
      });
      return {
        runId: args.runId,
        automationId: args.row.automationId,
        status: "paused_allowance" as const,
        steps: [],
        errorCode: claimed.reason,
      };
    }

    if (args.controls.allowancePaused) {
      yield* internal
        .SetAllowancePause(
          { workspaceId: args.row.workspaceId, paused: false, reason: null },
          { commandId: `clear-allowance:${args.row.workspaceId}:${args.runId}` },
        )
        .pipe(Effect.orDie);
    }

    const executed = yield* runAutomationSteps({
      workspaceId: args.row.workspaceId,
      automationId: args.row.automationId,
      runId: args.runId,
      spec: args.spec,
      facts: args.facts,
      subjectId: args.subjectId,
      controls: args.controls,
      now: args.now,
    });

    if (executed.status === "succeeded" && cooldownSeconds > 0) {
      yield* store.markCooldown({
        workspaceId: args.row.workspaceId,
        automationId: args.row.automationId,
        subjectKey,
        at: args.now,
      });
    }

    if (executed.status !== "waiting_approval") {
      yield* internal
        .FinishRun(
          {
            runId: args.runId,
            workspaceId: args.row.workspaceId,
            status: executed.status,
            steps: executed.steps,
            errorCode: executed.errorCode,
          },
          { commandId: `finish:${args.runId}` },
        )
        .pipe(Effect.orDie);
      yield* store.putRun({
        runId: args.runId,
        workspaceId: args.row.workspaceId,
        automationId: args.row.automationId,
        kind: args.row.kind,
        triggerType: args.triggerType,
        eventId: args.eventId,
        subjectId: args.subjectId,
        status: executed.status,
        metered: true,
        steps: executed.steps,
        errorCode: executed.errorCode,
        startedAt: args.now,
        finishedAt: args.now,
      });
    }
    for (const step of executed.steps) {
      yield* store.recordAction({
        actionId: step.actionId ?? `${args.runId}:step:${step.stepIndex}`,
        workspaceId: args.row.workspaceId,
        automationId: args.row.automationId,
        runId: args.runId,
        stepType: step.stepType,
        subjectId: args.subjectId,
        status: step.status,
        errorCode: step.errorCode,
        executedAt: args.now,
      });
    }

    return {
      runId: args.runId,
      automationId: args.row.automationId,
      status: executed.status,
      steps: executed.steps,
      errorCode: executed.errorCode,
    };
  });

/** Dispatch an inbound domain event against all matching active event automations. */
export const dispatchAutomationEvent = (event: IncomingAutomationEvent) =>
  Effect.gen(function* () {
    const store = yield* RunStore;
    const index = yield* AutomationIndex;
    const internal = yield* InternalApi.Client;

    // Loop prevention: messages/comments emitted by automations NEVER re-trigger automations.
    if (event.automated === true) return [] as ReadonlyArray<RunExecutionResult>;
    if (yield* store.isAutomatedOutput(event.workspaceId, event.resourceId)) {
      return [] as ReadonlyArray<RunExecutionResult>;
    }

    // Inbound contact replies automatically stop active drip sequences configured with stopOn: ["reply"].
    if (event.type === "message.received") {
      const contactIdRaw =
        resolvePath(event.facts, "contact.id") ??
        resolvePath(event.facts, "message.contactId") ??
        resolvePath(event.facts, "message.conversationId");
      if (Predicate.isString(contactIdRaw) && contactIdRaw.length > 0) {
        yield* handleInboundReplyForSequences({
          workspaceId: event.workspaceId,
          contactId: contactIdRaw,
          now: event.occurredAt,
        });
      }
    }

    const matching = yield* index.listActiveByEvent(event.workspaceId, event.type);
    if (matching.length === 0) return [] as ReadonlyArray<RunExecutionResult>;

    const controls =
      (yield* internal.InternalControls.get(event.workspaceId, { atLeast: [] }).pipe(
        Effect.orDie,
      )) ?? initialControls;

    const results: Array<RunExecutionResult> = [];
    for (const row of matching) {
      if (row.spec === null) continue;
      const runId = eventRunId(row.automationId, event.eventId);
      const result = yield* executeCandidate({
        row,
        spec: row.spec,
        runId,
        triggerType: event.type,
        eventId: event.eventId,
        subjectId: event.resourceId,
        facts: event.facts,
        now: event.occurredAt,
        controls,
      });
      results.push(result);
    }

    return results;
  });

/** Tick all active scheduled automations due at `now`. */
export const tickScheduledAutomations = (now: DateTime.Utc) =>
  Effect.gen(function* () {
    const index = yield* AutomationIndex;
    const store = yield* RunStore;
    const triggers = yield* Triggers;
    const internal = yield* InternalApi.Client;

    const active = yield* index.listActiveScheduled;
    const results: Array<RunExecutionResult> = [];

    for (const row of active) {
      if (row.spec === null || row.spec.trigger.type !== "schedule") continue;
      const intervalMs = scheduleIntervalMs[row.spec.trigger.every];
      const lastTick = yield* store.lastScheduleTickAt(row.automationId);
      const nowMs = DateTime.toEpochMillis(now);
      if (lastTick !== null && nowMs - DateTime.toEpochMillis(lastTick) < intervalMs) {
        continue;
      }

      const controls =
        (yield* internal.InternalControls.get(row.workspaceId, { atLeast: [] }).pipe(
          Effect.orDie,
        )) ?? initialControls;

      const windowMs = parseDurationMs(row.spec.trigger.subjects.publishedWithin) ?? 86_400_000;
      const publishedSinceIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs - windowMs));
      const candidates = yield* triggers.listCandidatePosts({
        workspaceId: row.workspaceId,
        publishedSinceIso,
        ...(row.spec.trigger.subjects.socialAccountIds === undefined
          ? {}
          : { socialAccountIds: row.spec.trigger.subjects.socialAccountIds }),
        ...(row.spec.trigger.subjects.platforms === undefined
          ? {}
          : { platforms: row.spec.trigger.subjects.platforms }),
      });

      const bucket = String(Math.floor(nowMs / intervalMs));
      for (const candidate of candidates) {
        const facts = {
          post: {
            id: candidate.postId,
            platform: candidate.platform,
            socialAccountId: candidate.socialAccountId,
            publishedAt: candidate.publishedAt,
          },
          metrics: candidate.metrics,
        };
        const runId = scheduleRunId(row.automationId, bucket, candidate.postId);
        const result = yield* executeCandidate({
          row,
          spec: row.spec,
          runId,
          triggerType: `schedule:${row.spec.trigger.every}`,
          eventId: null,
          subjectId: candidate.postId,
          facts,
          now,
          controls,
        });
        results.push(result);
      }

      yield* store.markScheduleTick({
        workspaceId: row.workspaceId,
        automationId: row.automationId,
        at: now,
      });
    }

    return results;
  });

/**
 * Resume remaining steps of a run after a human approves an `approval.request` step.
 * Honors global & per-ad-account kill switches and finalizes the `Run`.
 */
export const resumeApprovedRun = (args: {
  readonly approval: ApprovalRow;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const index = yield* AutomationIndex;
    const store = yield* RunStore;
    const internal = yield* InternalApi.Client;
    const approvalsPort = yield* ApprovalsPort;

    // Atomically claim the paused run so Idempotency-Key HTTP retries or concurrent resumes
    // execute remainingSteps at most once.
    const claimedRun = yield* store.claimRunForResume({
      runId: args.approval.runId,
      approvalId: args.approval.approvalId,
    });
    if (claimedRun === null) {
      const current = yield* store.getRun(args.approval.runId);
      return {
        status: current?.status ?? ("skipped" as const),
        steps: current?.steps ?? [],
        errorCode: current?.errorCode ?? null,
      };
    }

    yield* approvalsPort.notify({
      workspaceId: args.approval.workspaceId,
      automationId: args.approval.automationId,
      approvalId: args.approval.approvalId,
      actionType: args.approval.actionType,
      status: "approved",
      expiresAt: args.approval.expiresAt,
    });

    const controls =
      (yield* internal.InternalControls.get(args.approval.workspaceId, { atLeast: [] }).pipe(
        Effect.orDie,
      )) ?? initialControls;
    const autoRow = yield* index.get(args.approval.automationId);
    const priorSteps = claimedRun.steps;

    if (controls.paused || autoRow?.spec == null) {
      const status: RunStatus = "skipped";
      const errorCode = controls.paused ? "workspace_paused" : "automation_deleted";
      yield* internal
        .FinishRun(
          {
            runId: args.approval.runId,
            workspaceId: args.approval.workspaceId,
            status,
            steps: priorSteps,
            errorCode,
          },
          { commandId: `finish-appr:${args.approval.approvalId}` },
        )
        .pipe(Effect.orDie);
      yield* store.putRun({
        ...claimedRun,
        status,
        errorCode,
        finishedAt: args.now,
      });
      return { status, steps: priorSteps, errorCode };
    }

    const resumed = yield* runAutomationSteps({
      workspaceId: args.approval.workspaceId,
      automationId: args.approval.automationId,
      runId: args.approval.runId,
      spec: autoRow.spec,
      facts: args.approval.facts,
      subjectId: args.approval.subjectId,
      controls,
      steps: args.approval.remainingSteps,
      priorSteps,
      stepOffset: args.approval.stepIndex + 1,
      now: args.now,
    });

    const allSteps = [...priorSteps, ...resumed.steps];
    if (resumed.status !== "waiting_approval") {
      yield* internal
        .FinishRun(
          {
            runId: args.approval.runId,
            workspaceId: args.approval.workspaceId,
            status: resumed.status,
            steps: allSteps,
            errorCode: resumed.errorCode,
          },
          { commandId: `finish-appr:${args.approval.approvalId}` },
        )
        .pipe(Effect.orDie);
      yield* store.putRun({
        ...claimedRun,
        status: resumed.status,
        steps: allSteps,
        errorCode: resumed.errorCode,
        finishedAt: args.now,
      });
    }
    for (const step of resumed.steps) {
      yield* store.recordAction({
        actionId: step.actionId ?? `${args.approval.runId}:step:${step.stepIndex}`,
        workspaceId: args.approval.workspaceId,
        automationId: args.approval.automationId,
        runId: args.approval.runId,
        stepType: step.stepType,
        subjectId: args.approval.subjectId,
        status: step.status,
        errorCode: step.errorCode,
        executedAt: args.now,
      });
    }

    return { status: resumed.status, steps: allSteps, errorCode: resumed.errorCode };
  });

/** Finalize a paused run whose approval was rejected by a workspace member. */
export const finalizeRejectedApproval = (args: {
  readonly approval: ApprovalRow;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const store = yield* RunStore;
    const internal = yield* InternalApi.Client;
    const approvalsPort = yield* ApprovalsPort;

    const claimedRun = yield* store.claimRunForResume({
      runId: args.approval.runId,
      approvalId: args.approval.approvalId,
    });
    if (claimedRun === null) return;

    yield* approvalsPort.notify({
      workspaceId: args.approval.workspaceId,
      automationId: args.approval.automationId,
      approvalId: args.approval.approvalId,
      actionType: args.approval.actionType,
      status: "rejected",
      expiresAt: args.approval.expiresAt,
    });

    const priorSteps = claimedRun.steps;
    yield* internal
      .FinishRun(
        {
          runId: args.approval.runId,
          workspaceId: args.approval.workspaceId,
          status: "skipped",
          steps: priorSteps,
          errorCode: "approval_rejected",
        },
        { commandId: `finish-rej:${args.approval.approvalId}` },
      )
      .pipe(Effect.orDie);
    yield* store.putRun({
      ...claimedRun,
      status: "skipped",
      errorCode: "approval_rejected",
      finishedAt: args.now,
    });
  });

/** Sweep expired pending approval requests and mark their paused runs as skipped (`approval_expired`). */
export const expireDueApprovals = (now: DateTime.Utc, limit = 100) =>
  Effect.gen(function* () {
    const approvalStore = yield* ApprovalStore;
    const runStore = yield* RunStore;
    const internal = yield* InternalApi.Client;
    const approvalsPort = yield* ApprovalsPort;

    const expired = yield* approvalStore.listExpiredPending(now, limit);
    let expiredCount = 0;
    for (const approval of expired) {
      const expireResult = yield* internal
        .ExpireApproval(
          { approvalId: approval.approvalId, workspaceId: approval.workspaceId },
          { commandId: `expire-appr:${approval.approvalId}`, consistency: "strong" },
        )
        .pipe(Effect.orDie);
      if (!expireResult.reply.expired) {
        continue;
      }
      yield* approvalStore.putApproval({
        ...approval,
        status: "expired",
        decidedAt: now,
      });
      const claimedRun = yield* runStore.claimRunForResume({
        runId: approval.runId,
        approvalId: approval.approvalId,
      });
      if (claimedRun === null) {
        const existingRun = yield* runStore.getRun(approval.runId);
        if (existingRun !== null) {
          continue;
        }
      }
      yield* approvalsPort.notify({
        workspaceId: approval.workspaceId,
        automationId: approval.automationId,
        approvalId: approval.approvalId,
        actionType: approval.actionType,
        status: "expired",
        expiresAt: approval.expiresAt,
      });
      const priorSteps = claimedRun?.steps ?? [];
      yield* internal
        .FinishRun(
          {
            runId: approval.runId,
            workspaceId: approval.workspaceId,
            status: "skipped",
            steps: priorSteps,
            errorCode: "approval_expired",
          },
          { commandId: `finish-exp:${approval.approvalId}` },
        )
        .pipe(Effect.orDie);
      if (claimedRun !== null) {
        yield* runStore.putRun({
          ...claimedRun,
          status: "skipped",
          errorCode: "approval_expired",
          finishedAt: now,
        });
      }
      expiredCount += 1;
    }

    return expiredCount;
  });
