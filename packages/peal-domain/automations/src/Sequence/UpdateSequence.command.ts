import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { VersionConflict } from "../Automation/VersionConflict.rejection.ts";
import { InvalidSequenceSpec } from "./InvalidSequenceSpec.rejection.ts";
import { SequenceId } from "./Sequence.id.ts";
import { SequenceNotFound } from "./SequenceNotFound.rejection.ts";
import { SequenceSpec } from "./SequenceSpec.ts";

/** Recorded when a drip sequence spec is updated. */
export class SequenceUpdated extends Domain.Event("SequenceUpdated", {
  spec: SequenceSpec,
  version: Schema.Int,
}) {}

/** Update an existing drip sequence, optionally guarding with `expectedVersion` (`If-Match`). */
export class UpdateSequence extends Domain.Command(
  "UpdateSequence",
  {
    middleware: [Session, Audited],
    input: {
      sequenceId: SequenceId,
      workspaceId: WorkspaceId,
      spec: SequenceSpec,
      expectedVersion: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    },
    events: [SequenceUpdated],
    rejects: [MissingPermission, SequenceNotFound, VersionConflict, InvalidSequenceSpec],
    reply: {
      sequenceId: SequenceId,
      version: Schema.Int,
    },
  },
  {
    description:
      "Updates a drip sequence's steps and stop conditions, with optional optimistic concurrency via expectedVersion. Needs automations:manage.",
  },
) {}
