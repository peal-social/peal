import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { foldSequence, Sequence, SequenceState } from "./Sequence.aggregate.ts";
import { SequenceNotFound } from "./SequenceNotFound.rejection.ts";

/** Live read view of one drip sequence, scoped to its workspace. */
export class SequenceDetails extends Domain.View(
  "SequenceDetails",
  {
    from: [Sequence],
    key: Sequence,
    state: SequenceState,
    initial: { _tag: "Absent" },
    middleware: [Session],
    rejects: [MissingPermission, SequenceNotFound],
    evolve: {
      SequenceCreated: (s, e, { at, source }) => foldSequence.SequenceCreated(s, e, source.id, at),
      SequenceUpdated: (s, e, { at }) => foldSequence.SequenceUpdated(s, e, at),
      SequenceActivated: (s, e, { at }) => foldSequence.SequenceActivated(s, e, at),
      SequencePaused: (s, e, { at }) => foldSequence.SequencePaused(s, e, at),
      SequenceDeleted: () => foldSequence.SequenceDeleted(),
      SequenceErased: () => foldSequence.SequenceErased(),
    },
  },
  {
    description:
      "Reads one drip sequence's configuration, status, and version. Needs automations:read.",
  },
) {}

/** Member-scoped read handler for `SequenceDetails`. */
export const SequenceDetailsLive = SequenceDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Present") {
        return yield* SequenceNotFound.make({ sequenceId: request.key.id });
      }
      yield* memberWith(readAutomations, state.workspaceId);
    }),
  ),
);
