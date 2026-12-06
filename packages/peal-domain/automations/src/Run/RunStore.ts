import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ApprovalId } from "../Approval/Approval.id.ts";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationKind } from "../RuleSpec.ts";
import { RunId } from "./Run.id.ts";
import { RunStatus, StepOutcome } from "./StartRun.command.ts";

/** Whether a run status is terminal and must never regress back to `running` or `waiting_approval`. */
export const isTerminalRunStatus = (status: RunStatus): boolean =>
  status === "succeeded" ||
  status === "failed" ||
  status === "skipped" ||
  status === "paused_allowance";

/** Indexed run row for `GET /api/v1/automations/{id}/runs`. */
export const RunRow = Schema.Struct({
  runId: RunId,
  workspaceId: WorkspaceId,
  automationId: AutomationId,
  kind: AutomationKind,
  triggerType: Schema.String,
  eventId: Schema.NullOr(Schema.String),
  subjectId: Schema.NullOr(Schema.String),
  status: RunStatus,
  metered: Schema.Boolean,
  steps: Schema.Array(StepOutcome),
  errorCode: Schema.NullOr(Schema.String),
  startedAt: Schema.DateTimeUtc,
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type RunRow = typeof RunRow.Type;

/** Indexed check evaluation row for `GET /api/v1/automations/{id}/checks`. */
export const CheckRow = Schema.Struct({
  checkId: Schema.String,
  workspaceId: WorkspaceId,
  automationId: AutomationId,
  subjectId: Schema.NullOr(Schema.String),
  matched: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
  checkedAt: Schema.DateTimeUtc,
});
export type CheckRow = typeof CheckRow.Type;

/** Indexed action audit row for `GET /api/v1/automations/actions`. */
export const ActionRow = Schema.Struct({
  actionId: Schema.String,
  workspaceId: WorkspaceId,
  automationId: AutomationId,
  runId: RunId,
  stepType: Schema.String,
  subjectId: Schema.NullOr(Schema.String),
  status: Schema.Literals(["succeeded", "failed", "skipped", "waiting_approval"]),
  errorCode: Schema.NullOr(Schema.String),
  executedAt: Schema.DateTimeUtc,
});
export type ActionRow = typeof ActionRow.Type;

/**
 * Operational read/guard store for automation runs, checks, actions,
 * cooldowns, daily change budgets, and loop-prevention markers.
 */
export class RunStore extends Context.Service<
  RunStore,
  {
    readonly insertRunIfAbsent: (row: RunRow) => Effect.Effect<void>;
    readonly putRun: (row: RunRow) => Effect.Effect<void>;
    readonly claimRunForResume: (args: {
      readonly runId: RunId;
      readonly approvalId: ApprovalId;
    }) => Effect.Effect<RunRow | null>;
    readonly getRun: (runId: RunId) => Effect.Effect<RunRow | null>;
    readonly pageRuns: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: AutomationId;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<RunRow>;
      readonly cursor: string | null;
    }>;
    readonly recordCheck: (row: CheckRow) => Effect.Effect<void>;
    readonly pageChecks: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: AutomationId;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<CheckRow>;
      readonly cursor: string | null;
    }>;
    readonly recordAction: (row: ActionRow) => Effect.Effect<void>;
    readonly pageActions: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: Option.Option<AutomationId>;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<ActionRow>;
      readonly cursor: string | null;
    }>;
    readonly countActionsOnDay: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: AutomationId;
      readonly dayUtc: string;
    }) => Effect.Effect<number>;
    readonly lastCooldownAt: (args: {
      readonly automationId: AutomationId;
      readonly subjectKey: string;
    }) => Effect.Effect<DateTime.Utc | null>;
    readonly markCooldown: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: AutomationId;
      readonly subjectKey: string;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void>;
    readonly markAutomatedOutput: (args: {
      readonly workspaceId: WorkspaceId;
      readonly outputId: string;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void>;
    readonly isAutomatedOutput: (
      workspaceId: WorkspaceId,
      outputId: string,
    ) => Effect.Effect<boolean>;
    readonly lastScheduleTickAt: (automationId: AutomationId) => Effect.Effect<DateTime.Utc | null>;
    readonly markScheduleTick: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: AutomationId;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/RunStore") {}

/** In-memory `RunStore` for tests, stories, and local development. */
export const MemoryRunStore = Layer.sync(RunStore, () => {
  const runs = new Map<string, RunRow>();
  const checks = new Map<string, CheckRow>();
  const actions = new Map<string, ActionRow>();
  const cooldowns = new Map<
    string,
    { readonly workspaceId: WorkspaceId; readonly at: DateTime.Utc }
  >();
  const automatedOutputs = new Map<
    string,
    { readonly workspaceId: WorkspaceId; readonly at: DateTime.Utc }
  >();
  const scheduleTicks = new Map<
    string,
    { readonly workspaceId: WorkspaceId; readonly at: DateTime.Utc }
  >();

  return RunStore.of({
    insertRunIfAbsent: (row) =>
      Effect.sync(() => {
        if (!runs.has(row.runId)) {
          runs.set(row.runId, row);
        }
      }),
    putRun: (row) =>
      Effect.sync(() => {
        const existing = runs.get(row.runId);
        if (existing === undefined) {
          runs.set(row.runId, row);
          return;
        }
        if (isTerminalRunStatus(existing.status)) {
          return;
        }
        if (isTerminalRunStatus(row.status)) {
          runs.set(row.runId, row);
          return;
        }
        if (row.status === "waiting_approval") {
          if (
            existing.status === "running" ||
            (existing.status === "waiting_approval" && row.steps.length >= existing.steps.length)
          ) {
            runs.set(row.runId, row);
          }
          return;
        }
        if (existing.status === "running" && row.steps.length >= existing.steps.length) {
          runs.set(row.runId, row);
        }
      }),
    claimRunForResume: ({ runId, approvalId }) =>
      Effect.sync(() => {
        const existing = runs.get(runId);
        if (existing === undefined || existing.status !== "waiting_approval") {
          return null;
        }
        const waitingStep = existing.steps.at(-1);
        if (
          waitingStep !== undefined &&
          waitingStep.status === "waiting_approval" &&
          waitingStep.actionId !== null &&
          waitingStep.actionId !== approvalId
        ) {
          return null;
        }
        const claimed: RunRow = { ...existing, status: "running" };
        runs.set(runId, claimed);
        return claimed;
      }),
    getRun: (runId) => Effect.sync(() => runs.get(runId) ?? null),
    pageRuns: ({ workspaceId, automationId, after, take }) =>
      Effect.sync(() => {
        const filtered = [...runs.values()]
          .filter((r) => r.workspaceId === workspaceId && r.automationId === automationId)
          .toSorted((a, b) => {
            const diff = DateTime.toEpochMillis(b.startedAt) - DateTime.toEpochMillis(a.startedAt);
            return diff !== 0 ? diff : b.runId.localeCompare(a.runId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((r) => r.runId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.runId ?? null) : null,
        };
      }),
    recordCheck: (row) => Effect.sync(() => void checks.set(row.checkId, row)),
    pageChecks: ({ workspaceId, automationId, after, take }) =>
      Effect.sync(() => {
        const filtered = [...checks.values()]
          .filter((c) => c.workspaceId === workspaceId && c.automationId === automationId)
          .toSorted((a, b) => {
            const diff = DateTime.toEpochMillis(b.checkedAt) - DateTime.toEpochMillis(a.checkedAt);
            return diff !== 0 ? diff : b.checkId.localeCompare(a.checkId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((c) => c.checkId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.checkId ?? null) : null,
        };
      }),
    recordAction: (row) => Effect.sync(() => void actions.set(row.actionId, row)),
    pageActions: ({ workspaceId, automationId, after, take }) =>
      Effect.sync(() => {
        const filtered = [...actions.values()]
          .filter(
            (a) =>
              a.workspaceId === workspaceId &&
              (Option.isNone(automationId) || a.automationId === automationId.value),
          )
          .toSorted((a, b) => {
            const diff =
              DateTime.toEpochMillis(b.executedAt) - DateTime.toEpochMillis(a.executedAt);
            return diff !== 0 ? diff : b.actionId.localeCompare(a.actionId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((a) => a.actionId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.actionId ?? null) : null,
        };
      }),
    countActionsOnDay: ({ workspaceId, automationId, dayUtc }) =>
      Effect.sync(
        () =>
          [...actions.values()].filter(
            (a) =>
              a.workspaceId === workspaceId &&
              a.automationId === automationId &&
              a.status === "succeeded" &&
              DateTime.formatIsoDateUtc(a.executedAt) === dayUtc,
          ).length,
      ),
    lastCooldownAt: ({ automationId, subjectKey }) =>
      Effect.sync(() => cooldowns.get(`${automationId}:${subjectKey}`)?.at ?? null),
    markCooldown: ({ workspaceId, automationId, subjectKey, at }) =>
      Effect.sync(() => void cooldowns.set(`${automationId}:${subjectKey}`, { workspaceId, at })),
    markAutomatedOutput: ({ workspaceId, outputId, at }) =>
      Effect.sync(
        () => void automatedOutputs.set(`${workspaceId}:${outputId}`, { workspaceId, at }),
      ),
    isAutomatedOutput: (workspaceId, outputId) =>
      Effect.sync(() => automatedOutputs.has(`${workspaceId}:${outputId}`)),
    lastScheduleTickAt: (automationId) =>
      Effect.sync(() => scheduleTicks.get(automationId)?.at ?? null),
    markScheduleTick: ({ workspaceId, automationId, at }) =>
      Effect.sync(() => void scheduleTicks.set(automationId, { workspaceId, at })),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [k, v] of runs) if (v.workspaceId === workspaceId) runs.delete(k);
        for (const [k, v] of checks) if (v.workspaceId === workspaceId) checks.delete(k);
        for (const [k, v] of actions) if (v.workspaceId === workspaceId) actions.delete(k);
        for (const [k, v] of cooldowns) if (v.workspaceId === workspaceId) cooldowns.delete(k);
        for (const [k, v] of automatedOutputs)
          if (v.workspaceId === workspaceId) automatedOutputs.delete(k);
        for (const [k, v] of scheduleTicks)
          if (v.workspaceId === workspaceId) scheduleTicks.delete(k);
      }),
  });
});
