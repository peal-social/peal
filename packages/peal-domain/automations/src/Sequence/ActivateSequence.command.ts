import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SequenceId } from "./Sequence.id.ts";
import { SequenceNotFound } from "./SequenceNotFound.rejection.ts";

/** Recorded when a drip sequence transitions to active. */
export class SequenceActivated extends Domain.Event("SequenceActivated", {
  version: Schema.Int,
}) {}

/** Activate a draft or paused drip sequence. */
export class ActivateSequence extends Domain.Command(
  "ActivateSequence",
  {
    middleware: [Session, Audited],
    input: {
      sequenceId: SequenceId,
      workspaceId: WorkspaceId,
    },
    events: [SequenceActivated],
    rejects: [MissingPermission, SequenceNotFound],
    reply: {
      sequenceId: SequenceId,
      status: Schema.Literal("active"),
      version: Schema.Int,
    },
  },
  {
    description:
      "Activates a drip sequence so contacts can be enrolled and steps sent. Needs automations:manage.",
  },
) {}
