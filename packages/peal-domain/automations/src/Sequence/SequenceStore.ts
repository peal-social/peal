import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EnrollmentStatus } from "./Enrollment.commands.ts";
import { EnrollmentId, SequenceId } from "./Sequence.id.ts";
import { SequenceSpec } from "./SequenceSpec.ts";

/** Indexed drip sequence row. */
export const SequenceRow = Schema.Struct({
  sequenceId: SequenceId,
  workspaceId: WorkspaceId,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  status: Schema.Literals(["draft", "active", "paused"]),
  version: Schema.Int,
  spec: SequenceSpec,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type SequenceRow = typeof SequenceRow.Type;

/** Indexed contact enrollment row. */
export const EnrollmentRow = Schema.Struct({
  enrollmentId: EnrollmentId,
  workspaceId: WorkspaceId,
  sequenceId: SequenceId,
  contactId: Schema.String,
  socialAccountId: Schema.NullOr(Schema.String),
  conversationId: Schema.NullOr(Schema.String),
  platform: Schema.NullOr(Schema.String),
  status: EnrollmentStatus,
  cycle: Schema.optionalKey(Schema.Int),
  currentStepIndex: Schema.Int,
  totalSteps: Schema.Int,
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
  stopReason: Schema.NullOr(Schema.String),
  enrolledAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type EnrollmentRow = typeof EnrollmentRow.Type;

/** Normalizes an enrollment row's monotonic cycle (defaults to 1 for legacy rows). */
export const enrollmentCycleOf = (row: Pick<EnrollmentRow, "cycle">): number => row.cycle ?? 1;

/** Arguments for atomically claiming a due sequence enrollment step before sending. */
export interface ClaimDueEnrollmentInput {
  readonly enrollmentId: EnrollmentId;
  readonly expectedCycle: number;
  readonly expectedStepIndex: number;
  readonly expectedNextDueAt: DateTime.Utc;
  readonly leaseUntil: DateTime.Utc;
  readonly now: DateTime.Utc;
}

/** Operational store for drip sequences and contact enrollments (due-step polling & reply stop lookup). */
export class SequenceStore extends Context.Service<
  SequenceStore,
  {
    readonly putSequence: (row: SequenceRow) => Effect.Effect<void>;
    readonly getSequence: (sequenceId: SequenceId) => Effect.Effect<SequenceRow | null>;
    readonly removeSequence: (sequenceId: SequenceId) => Effect.Effect<void>;
    readonly pageSequences: (args: {
      readonly workspaceId: WorkspaceId;
      readonly status: Option.Option<"draft" | "active" | "paused">;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<SequenceRow>;
      readonly cursor: string | null;
    }>;
    readonly ofWorkspaceSequences: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<ReadonlyArray<SequenceRow>>;

    readonly putEnrollment: (row: EnrollmentRow) => Effect.Effect<void>;
    readonly getEnrollment: (enrollmentId: EnrollmentId) => Effect.Effect<EnrollmentRow | null>;
    readonly pageEnrollments: (args: {
      readonly workspaceId: WorkspaceId;
      readonly sequenceId: SequenceId;
      readonly status: Option.Option<EnrollmentStatus>;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<EnrollmentRow>;
      readonly cursor: string | null;
    }>;
    readonly listDueEnrollments: (
      now: DateTime.Utc,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<EnrollmentRow>>;
    readonly claimDueEnrollment: (
      args: ClaimDueEnrollmentInput,
    ) => Effect.Effect<EnrollmentRow | null>;
    readonly listActiveEnrollmentsForContact: (
      workspaceId: WorkspaceId,
      contactId: string,
    ) => Effect.Effect<ReadonlyArray<EnrollmentRow>>;
    readonly ofWorkspaceEnrollments: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<ReadonlyArray<EnrollmentRow>>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/SequenceStore") {}

/** In-memory `SequenceStore` for stories, unit tests, and local development. */
export const MemorySequenceStore = Layer.sync(SequenceStore, () => {
  const sequences = new Map<string, SequenceRow>();
  const enrollments = new Map<string, EnrollmentRow>();

  const sortSeq = (a: SequenceRow, b: SequenceRow) =>
    DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt) ||
    b.sequenceId.localeCompare(a.sequenceId);

  const sortEnr = (a: EnrollmentRow, b: EnrollmentRow) =>
    DateTime.toEpochMillis(b.enrolledAt) - DateTime.toEpochMillis(a.enrolledAt) ||
    b.enrollmentId.localeCompare(a.enrollmentId);

  const slicePage = <T>(
    sorted: ReadonlyArray<T>,
    idOf: (row: T) => string,
    after: Option.Option<string>,
    take: number,
  ) => {
    const start = Option.match(after, {
      onNone: () => 0,
      onSome: (cursor) => {
        const idx = sorted.findIndex((row) => idOf(row) === cursor);
        return idx === -1 ? sorted.length : idx + 1;
      },
    });
    const window = sorted.slice(start, start + take + 1);
    const entries = window.slice(0, take);
    const last = entries.at(-1);
    return {
      entries,
      cursor: window.length > take && last !== undefined ? idOf(last) : null,
    };
  };

  return SequenceStore.of({
    putSequence: (row) => Effect.sync(() => void sequences.set(row.sequenceId, row)),
    getSequence: (sequenceId) => Effect.sync(() => sequences.get(sequenceId) ?? null),
    removeSequence: (sequenceId) => Effect.sync(() => void sequences.delete(sequenceId)),
    pageSequences: ({ workspaceId, status, after, take }) =>
      Effect.sync(() =>
        slicePage(
          [...sequences.values()]
            .filter(
              (row) =>
                row.workspaceId === workspaceId &&
                (Option.isNone(status) || row.status === status.value),
            )
            .toSorted(sortSeq),
          (row) => row.sequenceId,
          after,
          take,
        ),
      ),
    ofWorkspaceSequences: (workspaceId) =>
      Effect.sync(() =>
        [...sequences.values()].filter((row) => row.workspaceId === workspaceId).toSorted(sortSeq),
      ),
    putEnrollment: (row) =>
      Effect.sync(() => {
        const normalized: EnrollmentRow = { ...row, cycle: enrollmentCycleOf(row) };
        const existing = enrollments.get(row.enrollmentId);
        if (existing !== undefined) {
          const existingCycle = enrollmentCycleOf(existing);
          const incomingCycle = enrollmentCycleOf(normalized);
          if (incomingCycle < existingCycle) return;
          if (incomingCycle === existingCycle) {
            if (existing.status !== "active") return;
            if (normalized.status === "active") {
              if (normalized.currentStepIndex < existing.currentStepIndex) return;
              if (
                normalized.currentStepIndex === existing.currentStepIndex &&
                existing.nextDueAt !== null &&
                normalized.nextDueAt !== null &&
                DateTime.toEpochMillis(normalized.nextDueAt) <
                  DateTime.toEpochMillis(existing.nextDueAt)
              ) {
                return;
              }
            }
          }
        }
        enrollments.set(row.enrollmentId, normalized);
      }),
    getEnrollment: (enrollmentId) => Effect.sync(() => enrollments.get(enrollmentId) ?? null),
    pageEnrollments: ({ workspaceId, sequenceId, status, after, take }) =>
      Effect.sync(() =>
        slicePage(
          [...enrollments.values()]
            .filter(
              (row) =>
                row.workspaceId === workspaceId &&
                row.sequenceId === sequenceId &&
                (Option.isNone(status) || row.status === status.value),
            )
            .toSorted(sortEnr),
          (row) => row.enrollmentId,
          after,
          take,
        ),
      ),
    listDueEnrollments: (now, limit) =>
      Effect.sync(() => {
        const nowMs = DateTime.toEpochMillis(now);
        return [...enrollments.values()]
          .filter(
            (row) =>
              row.status === "active" &&
              row.nextDueAt !== null &&
              DateTime.toEpochMillis(row.nextDueAt) <= nowMs,
          )
          .toSorted(
            (a, b) => DateTime.toEpochMillis(a.nextDueAt!) - DateTime.toEpochMillis(b.nextDueAt!),
          )
          .slice(0, limit);
      }),
    claimDueEnrollment: ({
      enrollmentId,
      expectedCycle,
      expectedStepIndex,
      expectedNextDueAt,
      leaseUntil,
      now,
    }) =>
      Effect.sync(() => {
        const current = enrollments.get(enrollmentId);
        if (
          current === undefined ||
          current.status !== "active" ||
          enrollmentCycleOf(current) !== expectedCycle ||
          current.currentStepIndex !== expectedStepIndex ||
          current.nextDueAt === null ||
          DateTime.toEpochMillis(current.nextDueAt) !== DateTime.toEpochMillis(expectedNextDueAt) ||
          DateTime.toEpochMillis(current.nextDueAt) > DateTime.toEpochMillis(now)
        ) {
          return null;
        }
        const claimed: EnrollmentRow = {
          ...current,
          cycle: expectedCycle,
          nextDueAt: leaseUntil,
          updatedAt: now,
        };
        enrollments.set(enrollmentId, claimed);
        return claimed;
      }),
    listActiveEnrollmentsForContact: (workspaceId, contactId) =>
      Effect.sync(() =>
        [...enrollments.values()].filter(
          (row) =>
            row.workspaceId === workspaceId &&
            row.contactId === contactId &&
            row.status === "active",
        ),
      ),
    ofWorkspaceEnrollments: (workspaceId) =>
      Effect.sync(() =>
        [...enrollments.values()]
          .filter((row) => row.workspaceId === workspaceId)
          .toSorted(sortEnr),
      ),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, row] of sequences) {
          if (row.workspaceId === workspaceId) sequences.delete(id);
        }
        for (const [id, row] of enrollments) {
          if (row.workspaceId === workspaceId) enrollments.delete(id);
        }
      }),
  });
});
