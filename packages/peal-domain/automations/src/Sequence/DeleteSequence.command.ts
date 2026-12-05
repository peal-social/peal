import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SequenceId } from "./Sequence.id.ts";
import { SequenceNotFound } from "./SequenceNotFound.rejection.ts";

/** Recorded when a drip sequence is deleted by a member. */
export class SequenceDeleted extends Domain.Event("SequenceDeleted", {}) {}

/** Delete a drip sequence. */
export class DeleteSequence extends Domain.Command(
  "DeleteSequence",
  {
    middleware: [Session, Audited],
    input: {
      sequenceId: SequenceId,
      workspaceId: WorkspaceId,
    },
    events: [SequenceDeleted],
    rejects: [MissingPermission, SequenceNotFound],
    reply: {
      sequenceId: SequenceId,
    },
  },
  {
    description: "Deletes a drip sequence from the workspace. Needs automations:manage.",
  },
) {}

/** Recorded when a drip sequence is erased during workspace erasure. */
export class SequenceErased extends Domain.Event("SequenceErased", {}) {}

/** Internal command erasing a drip sequence during workspace erasure. */
export class EraseSequence extends Domain.Command(
  "EraseSequence",
  {
    input: {
      sequenceId: SequenceId,
      workspaceId: WorkspaceId,
    },
    events: [SequenceErased],
  },
  {
    description: "Erases a drip sequence as part of workspace erasure.",
  },
) {}
