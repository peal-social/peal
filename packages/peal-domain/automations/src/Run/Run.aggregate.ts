import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationKind } from "../RuleSpec.ts";
import { EraseRun, FinishRun, RunErased, RunFinished } from "./FinishRun.command.ts";
import { RunId } from "./Run.id.ts";
import { RunStarted, RunStatus, StartRun, StepOutcome } from "./StartRun.command.ts";

/** State of one automation run aggregate (zero PII). */
export const RunState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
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
  }),
]);
export type RunState = typeof RunState.Type;

export const foldRun = {
  RunStarted: (_s: RunState, e: RunStarted, at: DateTime.Utc): RunState => ({
    _tag: "Present",
    runId: e.runId,
    workspaceId: e.workspaceId,
    automationId: e.automationId,
    kind: e.kind,
    triggerType: e.triggerType,
    eventId: e.eventId,
    subjectId: e.subjectId,
    status: "running",
    metered: e.metered,
    steps: [],
    errorCode: null,
    startedAt: at,
    finishedAt: null,
  }),
  RunFinished: (s: RunState, e: RunFinished, at: DateTime.Utc): RunState =>
    s._tag === "Present"
      ? {
          ...s,
          status: e.status,
          steps: e.steps,
          errorCode: e.errorCode,
          finishedAt: e.status === "waiting_approval" ? null : at,
        }
      : s,
  RunErased: (): RunState => ({ _tag: "Absent" }),
};

/**
 * One automation execution run, keyed by a deterministic `RunId` so redelivered
 * events or duplicate ticks never execute twice. Contains zero PII.
 */
export class Run extends Domain.Aggregate(
  "Run",
  {
    id: RunId,
    state: RunState,
    initial: { _tag: "Absent" },
    commands: [StartRun, FinishRun, EraseRun],
    keyOf: (cmd) => cmd.runId,
    decide: {
      StartRun: (s, cmd) =>
        s._tag === "Present"
          ? []
          : [
              RunStarted.make({
                runId: cmd.runId,
                workspaceId: cmd.workspaceId,
                automationId: cmd.automationId,
                kind: cmd.kind,
                triggerType: cmd.triggerType,
                eventId: cmd.eventId,
                subjectId: cmd.subjectId,
                metered: cmd.metered,
              }),
            ],
      FinishRun: (s, cmd) =>
        s._tag !== "Present" ||
        s.workspaceId !== cmd.workspaceId ||
        (s.status !== "running" && s.status !== "waiting_approval")
          ? []
          : [
              RunFinished.make({
                workspaceId: cmd.workspaceId,
                status: cmd.status,
                steps: cmd.steps,
                errorCode: cmd.errorCode,
              }),
            ],
      EraseRun: (s, cmd) =>
        s._tag === "Absent" ? [] : [RunErased.make({ workspaceId: cmd.workspaceId })],
    },
    evolve: {
      RunStarted: (s, e, { at }) => foldRun.RunStarted(s, e, at),
      RunFinished: (s, e, { at }) => foldRun.RunFinished(s, e, at),
      RunErased: () => foldRun.RunErased(),
    },
    reply: {
      StartRun: (s, events) => ({
        runId: s._tag === "Present" ? s.runId : RunId.make("absent"),
        duplicate: events.length === 0,
      }),
      FinishRun: (s) => ({
        runId: s._tag === "Present" ? s.runId : RunId.make("absent"),
        status: s._tag === "Present" ? s.status : ("skipped" as const),
      }),
    },
  },
  {
    description:
      "One idempotent automation execution run (zero PII): deterministic RunId prevents duplicate execution on event redelivery.",
  },
) {}
