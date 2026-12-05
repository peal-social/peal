import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SequenceId } from "./Sequence.id.ts";
import { SequenceNotFound } from "./SequenceNotFound.rejection.ts";

/** Recorded when a drip sequence is paused. */
export class SequencePaused extends Domain.Event("SequencePaused", {
  version: Schema.Int,
}) {}

/** Pause an active drip sequence. */
export class PauseSequence extends Domain.Command(
  "PauseSequence",
  {
    middleware: [Session, Audited],
    input: {
      sequenceId: SequenceId,
      workspaceId: WorkspaceId,
    },
    events: [SequencePaused],
    rejects: [MissingPermission, SequenceNotFound],
    reply: {
      sequenceId: SequenceId,
      status: Schema.Literal("paused"),
      version: Schema.Int,
    },
  },
  {
    description:
      "Pauses a drip sequence without deleting existing enrollments. Needs automations:manage.",
  },
) {}
