import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationKind } from "../RuleSpec.ts";
import { RunId } from "./Run.id.ts";

/** Non-PII outcome of one executed step in a run. */
export const StepOutcome = Schema.Struct({
  stepIndex: Schema.Int,
  stepType: Schema.String,
  status: Schema.Literals(["succeeded", "failed", "skipped", "waiting_approval"]),
  actionId: Schema.NullOr(Schema.String),
  errorCode: Schema.NullOr(Schema.String),
});
export type StepOutcome = typeof StepOutcome.Type;

/** Lifecycle status of an automation run. */
export const RunStatus = Schema.Literals([
  "running",
  "succeeded",
  "failed",
  "skipped",
  "paused_allowance",
  "waiting_approval",
]);
export type RunStatus = typeof RunStatus.Type;

/**
 * Recorded once per deterministic `RunId` when an automation run starts.
 * Carries zero PII (only ids, codes, and counts).
 */
export class RunStarted extends Domain.Event("RunStarted", {
  runId: RunId,
  workspaceId: WorkspaceId,
  automationId: AutomationId,
  kind: AutomationKind,
  triggerType: Schema.String,
  eventId: Schema.NullOr(Schema.String),
  subjectId: Schema.NullOr(Schema.String),
  metered: Schema.Boolean,
}) {}

/** Internal idempotent command starting a run; redelivered events return `duplicate: true` without emitting. */
export class StartRun extends Domain.Command(
  "StartRun",
  {
    input: {
      runId: RunId,
      workspaceId: WorkspaceId,
      automationId: AutomationId,
      kind: AutomationKind,
      triggerType: Schema.String,
      eventId: Schema.NullOr(Schema.String),
      subjectId: Schema.NullOr(Schema.String),
      metered: Schema.Boolean,
    },
    events: [RunStarted],
    reply: {
      runId: RunId,
      duplicate: Schema.Boolean,
    },
  },
  {
    description:
      "Idempotently starts an automation run under a deterministic RunId; redelivered events return duplicate: true.",
  },
) {}
