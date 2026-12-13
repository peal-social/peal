import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { VersionConflict } from "../Automation/VersionConflict.rejection.ts";
import { manageAutomations } from "../Permissions.ts";
import { ActivateSequence, SequenceActivated } from "./ActivateSequence.command.ts";
import {
  CreateSequence,
  SequenceAlreadyExists,
  SequenceCreated,
} from "./CreateSequence.command.ts";
import {
  DeleteSequence,
  EraseSequence,
  SequenceDeleted,
  SequenceErased,
} from "./DeleteSequence.command.ts";
import { InvalidSequenceSpec } from "./InvalidSequenceSpec.rejection.ts";
import { PauseSequence, SequencePaused } from "./PauseSequence.command.ts";
import { SequenceId } from "./Sequence.id.ts";
import { SequenceNotFound } from "./SequenceNotFound.rejection.ts";
import { SequenceSpec, validateSequenceSpec } from "./SequenceSpec.ts";
import { SequenceUpdated, UpdateSequence } from "./UpdateSequence.command.ts";

/** Internal state of the `Sequence` aggregate. */
export const SequenceState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
    sequenceId: SequenceId,
    workspaceId: WorkspaceId,
    spec: SequenceSpec,
    status: Schema.Literals(["draft", "active", "paused"]),
    version: Schema.Int,
    createdAt: Schema.DateTimeUtc,
    updatedAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Deleted", {}),
]);
export type SequenceState = typeof SequenceState.Type;

/** Pure state fold shared by `Sequence` aggregate and `SequenceDetails` view. */
export const foldSequence = {
  SequenceCreated: (
    _s: SequenceState,
    e: SequenceCreated,
    sequenceId: SequenceId,
    at: DateTime.Utc,
  ): SequenceState => ({
    _tag: "Present",
    sequenceId,
    workspaceId: e.workspaceId,
    spec: e.spec,
    status: e.status,
    version: e.version,
    createdAt: at,
    updatedAt: at,
  }),
  SequenceUpdated: (s: SequenceState, e: SequenceUpdated, at: DateTime.Utc): SequenceState =>
    s._tag === "Present" ? { ...s, spec: e.spec, version: e.version, updatedAt: at } : s,
  SequenceActivated: (s: SequenceState, e: SequenceActivated, at: DateTime.Utc): SequenceState =>
    s._tag === "Present" ? { ...s, status: "active", version: e.version, updatedAt: at } : s,
  SequencePaused: (s: SequenceState, e: SequencePaused, at: DateTime.Utc): SequenceState =>
    s._tag === "Present" ? { ...s, status: "paused", version: e.version, updatedAt: at } : s,
  SequenceDeleted: (): SequenceState => ({ _tag: "Deleted" }),
  SequenceErased: (): SequenceState => ({ _tag: "Absent" }),
};

/** Drip sequence lifecycle aggregate with optimistic concurrency and static validation. */
export class Sequence extends Domain.Aggregate(
  "Sequence",
  {
    id: SequenceId,
    state: SequenceState,
    initial: { _tag: "Absent" },
    commands: [
      CreateSequence,
      UpdateSequence,
      ActivateSequence,
      PauseSequence,
      DeleteSequence,
      EraseSequence,
    ],
    keyOf: (cmd) => cmd.sequenceId,
    decide: {
      CreateSequence: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Absent") {
          return yield* SequenceAlreadyExists.make({ sequenceId: cmd.sequenceId });
        }
        const violations = validateSequenceSpec(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidSequenceSpec.make({ violations: [...violations] });
        }

        return [
          SequenceCreated.make({
            workspaceId: cmd.workspaceId,
            spec: cmd.spec,
            status: cmd.activate === true ? "active" : "draft",
            version: 1,
          }),
        ];
      }),
      UpdateSequence: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* SequenceNotFound.make({ sequenceId: cmd.sequenceId });
        }
        if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== s.version) {
          return yield* VersionConflict.make({
            expected: cmd.expectedVersion,
            actual: s.version,
          });
        }
        const violations = validateSequenceSpec(cmd.spec);
        if (violations.length > 0) {
          return yield* InvalidSequenceSpec.make({ violations: [...violations] });
        }

        return [
          SequenceUpdated.make({
            spec: cmd.spec,
            version: s.version + 1,
          }),
        ];
      }),
      ActivateSequence: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* SequenceNotFound.make({ sequenceId: cmd.sequenceId });
        }

        if (s.status === "active") return [];
        return [SequenceActivated.make({ version: s.version + 1 })];
      }),
      PauseSequence: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* SequenceNotFound.make({ sequenceId: cmd.sequenceId });
        }

        if (s.status === "paused") return [];
        return [SequencePaused.make({ version: s.version + 1 })];
      }),
      DeleteSequence: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId) {
          return yield* SequenceNotFound.make({ sequenceId: cmd.sequenceId });
        }

        return [SequenceDeleted.make()];
      }),
      EraseSequence: (s, cmd) =>
        Effect.succeed(
          s._tag === "Present" && s.workspaceId === cmd.workspaceId ? [SequenceErased.make()] : [],
        ),
    },
    reply: {
      CreateSequence: (s) => ({
        sequenceId: s._tag === "Present" ? s.sequenceId : SequenceId.make("unknown"),
        status:
          s._tag === "Present" && s.status === "active" ? ("active" as const) : ("draft" as const),
        version: s._tag === "Present" ? s.version : 1,
      }),
      UpdateSequence: (s) => ({
        sequenceId: s._tag === "Present" ? s.sequenceId : SequenceId.make("unknown"),
        version: s._tag === "Present" ? s.version : 1,
      }),
      ActivateSequence: (s) => ({
        sequenceId: s._tag === "Present" ? s.sequenceId : SequenceId.make("unknown"),
        status: "active" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      PauseSequence: (s) => ({
        sequenceId: s._tag === "Present" ? s.sequenceId : SequenceId.make("unknown"),
        status: "paused" as const,
        version: s._tag === "Present" ? s.version : 1,
      }),
      DeleteSequence: () => ({ sequenceId: SequenceId.make("deleted") }),
    },
    evolve: {
      SequenceCreated: (s, e, { at, id }) => foldSequence.SequenceCreated(s, e, id, at),
      SequenceUpdated: (s, e, { at }) => foldSequence.SequenceUpdated(s, e, at),
      SequenceActivated: (s, e, { at }) => foldSequence.SequenceActivated(s, e, at),
      SequencePaused: (s, e, { at }) => foldSequence.SequencePaused(s, e, at),
      SequenceDeleted: () => foldSequence.SequenceDeleted(),
      SequenceErased: () => foldSequence.SequenceErased(),
    },
  },
  {
    description:
      "Manages timed contact drip sequences with step validation and optimistic concurrency.",
  },
) {}
