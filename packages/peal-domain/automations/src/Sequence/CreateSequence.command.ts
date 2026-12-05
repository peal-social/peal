import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InvalidSequenceSpec } from "./InvalidSequenceSpec.rejection.ts";
import { SequenceId } from "./Sequence.id.ts";
import { SequenceSpec } from "./SequenceSpec.ts";

/** A drip sequence with this id already exists. */
export class SequenceAlreadyExists extends Domain.Rejection(
  "SequenceAlreadyExists",
  { sequenceId: SequenceId },
  {
    httpApiStatus: 409,
    description: "A drip sequence with this id already exists.",
  },
) {}

/** Recorded when a workspace creates a drip sequence. */
export class SequenceCreated extends Domain.Event("SequenceCreated", {
  workspaceId: WorkspaceId,
  spec: SequenceSpec,
  status: Schema.Literals(["draft", "active"]),
  version: Schema.Int,
}) {}

/** Create a new drip sequence in the workspace. */
export class CreateSequence extends Domain.Command(
  "CreateSequence",
  {
    middleware: [Session, Audited],
    input: {
      sequenceId: SequenceId,
      workspaceId: WorkspaceId,
      spec: SequenceSpec,
      activate: Schema.optionalKey(Schema.Boolean),
    },
    events: [SequenceCreated],
    rejects: [MissingPermission, SequenceAlreadyExists, InvalidSequenceSpec],
    reply: {
      sequenceId: SequenceId,
      status: Schema.Literals(["draft", "active"]),
      version: Schema.Int,
    },
  },
  {
    description: "Creates a new timed drip sequence in the workspace. Needs automations:manage.",
  },
) {}
