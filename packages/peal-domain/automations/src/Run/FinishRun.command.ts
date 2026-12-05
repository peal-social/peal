import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RunId } from "./Run.id.ts";
import { RunStatus, StepOutcome } from "./StartRun.command.ts";

/**
 * Recorded when an automation run finishes (succeeded, failed, skipped,
 * paused_allowance, or waiting_approval). Carries zero PII.
 */
export class RunFinished extends Domain.Event("RunFinished", {
  workspaceId: WorkspaceId,
  status: RunStatus,
  steps: Schema.Array(StepOutcome),
  errorCode: Schema.NullOr(Schema.String),
}) {}

/** Internal command recording the terminal or waiting outcome of a run. */
export class FinishRun extends Domain.Command(
  "FinishRun",
  {
    input: {
      runId: RunId,
      workspaceId: WorkspaceId,
      status: RunStatus,
      steps: Schema.Array(StepOutcome),
      errorCode: Schema.NullOr(Schema.String),
    },
    events: [RunFinished],
    reply: { runId: RunId, status: RunStatus },
  },
  {
    description: "Records the outcome and step summaries of an automation run (zero PII).",
  },
) {}

/** Recorded during workspace erasure to clear a run aggregate. */
export class RunErased extends Domain.Event("RunErased", {
  workspaceId: WorkspaceId,
}) {}

/** Internal command erasing a run during workspace erasure. */
export class EraseRun extends Domain.Command(
  "EraseRun",
  {
    input: { runId: RunId, workspaceId: WorkspaceId },
    events: [RunErased],
  },
  {
    description: "Erases a run aggregate during workspace erasure.",
  },
) {}
