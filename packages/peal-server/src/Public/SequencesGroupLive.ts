import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schema from "effect/Schema";
import {
  EnrollmentNotFound,
  IdempotencyKeyReused,
  InvalidRequest,
  InvalidSequenceSpec,
  SequenceNotActive,
  SequenceNotFound,
  VersionConflict,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import type { EnrollmentSummarySchema, SequenceSummarySchema } from "peal-contract/SequencesGroup";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { enrollmentIdOf, SequenceId } from "peal-domain-automations/Sequence/Sequence.id";
import { SequenceSpec } from "peal-domain-automations/Sequence/SequenceSpec";
import {
  type EnrollmentRow,
  type SequenceRow,
  SequenceStore,
} from "peal-domain-automations/Sequence/SequenceStore";
import { computeNextDueAt } from "peal-domain-automations/SequenceEngine";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicSequence = typeof SequenceSummarySchema.Type;
type PublicEnrollment = typeof EnrollmentSummarySchema.Type;

const decodeSpec = Schema.decodeUnknownEffect(SequenceSpec);

const parseIfMatchVersion = (
  raw: string | undefined,
): Effect.Effect<number | undefined, InvalidRequest> => {
  if (raw === undefined || raw.trim() === "") return Effect.undefined;
  const cleaned = raw.trim().replace(/^W\//iu, "").replaceAll('"', "");
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return Effect.fail(
      InvalidRequest.make({
        field: "headers.if-match",
        issues: [
          {
            path: ["headers", "if-match"],
            message: "If-Match must be a positive integer version.",
          },
        ],
      }),
    );
  }
  return Effect.succeed(parsed);
};

const toPublicSequence = (row: {
  readonly sequenceId: string;
  readonly spec: SequenceSpec;
  readonly status: "draft" | "active" | "paused";
  readonly version: number;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
}): PublicSequence => ({
  id: row.sequenceId,
  name: row.spec.name,
  description: row.spec.description ?? null,
  status: row.status,
  version: row.version,
  socialAccountId: row.spec.socialAccountId ?? null,
  platform: row.spec.platform ?? null,
  stopOn: [...(row.spec.stopOn ?? ["reply"])],
  steps: [...row.spec.steps],
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toPublicSequenceFromRow = (row: SequenceRow): PublicSequence => toPublicSequence(row);

const toPublicEnrollment = (row: EnrollmentRow): PublicEnrollment => ({
  id: row.enrollmentId,
  sequenceId: row.sequenceId,
  contactId: row.contactId,
  socialAccountId: row.socialAccountId,
  conversationId: row.conversationId,
  platform: row.platform,
  status: row.status,
  currentStepIndex: row.currentStepIndex,
  totalSteps: row.totalSteps,
  nextDueAt: row.nextDueAt,
  stopReason: row.stopReason,
  enrolledAt: row.enrolledAt,
  updatedAt: row.updatedAt,
});

/** Public REST handlers for `/api/v1/sequences`. */
export const SequencesGroupLive = HttpApiBuilder.group(PublicApi, "sequences", (handlers) =>
  Effect.gen(function* () {
    const automations = yield* AutomationsApi.Client;
    const seqStore = yield* SequenceStore;

    const readSequence = (
      sequenceId: string,
      asCaller: { readonly headers: Record<string, string> },
    ) =>
      automations.SequenceDetails.get(SequenceId.make(sequenceId), asCaller).pipe(
        answer({ SequenceNotFound }),
        Effect.filterOrFail(
          (state) => state !== null && state._tag === "Present",
          () => SequenceNotFound.make({ sequenceId }),
        ),
      );

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const page = yield* automations
            .ListSequences(query.status === undefined ? {} : { status: query.status }, {
              ...asCaller,
              ...(query.cursor === undefined ? {} : { after: query.cursor }),
              ...(query.limit === undefined ? {} : { take: query.limit }),
            })
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicSequenceFromRow),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const { activate, ...specInput } = payload;
          const spec = yield* decodeSpec(specInput).pipe(Effect.orDie);
          const { commandId, idOf } = yield* idempotency(
            workspaceId,
            "sequences.create",
            headers["idempotency-key"],
            payload,
          );
          const sequenceId = SequenceId.make(`seq_${yield* idOf("sequence")}`);
          yield* automations
            .CreateSequence(
              {
                sequenceId,
                workspaceId,
                spec,
                ...(activate === undefined ? {} : { activate }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                InvalidSequenceSpec,
                SequenceAlreadyExists: () => IdempotencyKeyReused.make({}),
              }),
            );
          const created = yield* readSequence(sequenceId, asCaller).pipe(Effect.orDie);

          return toPublicSequence(created);
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readSequence(params.sequenceId, asCaller);

          return toPublicSequence(details);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const expectedVersion = yield* parseIfMatchVersion(headers["if-match"]);
          const spec = yield* decodeSpec(payload).pipe(Effect.orDie);
          const sequenceId = SequenceId.make(params.sequenceId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "sequences.update",
            headers["idempotency-key"],
            { sequenceId, expectedVersion, payload },
          );
          yield* automations
            .UpdateSequence(
              {
                sequenceId,
                workspaceId,
                spec,
                ...(expectedVersion === undefined ? {} : { expectedVersion }),
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(
              answer({
                SequenceNotFound,
                VersionConflict,
                InvalidSequenceSpec,
              }),
            );
          const updated = yield* readSequence(sequenceId, asCaller);

          return toPublicSequence(updated);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const sequenceId = SequenceId.make(params.sequenceId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "sequences.delete",
            headers["idempotency-key"],
            { sequenceId },
          );
          yield* automations
            .DeleteSequence(
              { sequenceId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ SequenceNotFound }));
        }),
      )
      .handle(
        "activate",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const sequenceId = SequenceId.make(params.sequenceId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "sequences.activate",
            headers["idempotency-key"],
            { sequenceId },
          );
          yield* automations
            .ActivateSequence(
              { sequenceId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ SequenceNotFound }));
          const details = yield* readSequence(sequenceId, asCaller);

          return toPublicSequence(details);
        }),
      )
      .handle(
        "pause",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const sequenceId = SequenceId.make(params.sequenceId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "sequences.pause",
            headers["idempotency-key"],
            { sequenceId },
          );
          yield* automations
            .PauseSequence(
              { sequenceId, workspaceId },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ SequenceNotFound }));
          const details = yield* readSequence(sequenceId, asCaller);

          return toPublicSequence(details);
        }),
      )
      .handle(
        "enroll",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readSequence(params.sequenceId, asCaller);
          if (details.status !== "active") {
            return yield* SequenceNotActive.make({
              sequenceId: details.sequenceId,
              status: details.status,
            });
          }
          const firstStep = details.spec.steps[0];
          const now = yield* DateTime.now;
          const nextDueAt = computeNextDueAt(now, firstStep?.after ?? "0m");
          const enrollmentId = enrollmentIdOf(details.sequenceId, payload.contactId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "sequences.enroll",
            headers["idempotency-key"],
            { sequenceId: details.sequenceId, contactId: payload.contactId },
          );
          const socialAccountId = payload.socialAccountId ?? details.spec.socialAccountId ?? null;
          const conversationId = payload.conversationId ?? null;
          const platform = payload.platform ?? details.spec.platform ?? null;

          const res = yield* automations
            .EnrollContact(
              {
                enrollmentId,
                workspaceId,
                sequenceId: details.sequenceId,
                contactId: payload.contactId,
                socialAccountId,
                conversationId,
                platform,
                nextDueAt,
                totalSteps: details.spec.steps.length,
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({}));

          if (!res.reply.alreadyActive) {
            yield* seqStore.putEnrollment({
              enrollmentId,
              workspaceId,
              sequenceId: details.sequenceId,
              contactId: payload.contactId,
              socialAccountId,
              conversationId,
              platform,
              status: "active",
              cycle: res.reply.cycle,
              currentStepIndex: 0,
              totalSteps: details.spec.steps.length,
              nextDueAt,
              stopReason: null,
              enrolledAt: now,
              updatedAt: now,
            });
          }
          const stored = (yield* seqStore.getEnrollment(enrollmentId)) ?? {
            enrollmentId,
            workspaceId,
            sequenceId: details.sequenceId,
            contactId: payload.contactId,
            socialAccountId,
            conversationId,
            platform,
            status: "active" as const,
            cycle: res.reply.cycle,
            currentStepIndex: 0,
            totalSteps: details.spec.steps.length,
            nextDueAt,
            stopReason: null,
            enrolledAt: now,
            updatedAt: now,
          };

          return toPublicEnrollment(stored);
        }),
      )
      .handle(
        "unenroll",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readSequence(params.sequenceId, asCaller);
          const enrollmentId = enrollmentIdOf(details.sequenceId, params.contactId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "sequences.unenroll",
            headers["idempotency-key"],
            { sequenceId: details.sequenceId, contactId: params.contactId },
          );
          yield* automations
            .UnenrollContact(
              {
                enrollmentId,
                workspaceId,
                sequenceId: details.sequenceId,
                contactId: params.contactId,
              },
              {
                ...asCaller,
                ...(commandId === undefined ? {} : { commandId }),
                consistency: "strong",
              },
            )
            .pipe(answer({ EnrollmentNotFound }));
          const existing = yield* seqStore.getEnrollment(enrollmentId);
          if (existing !== null) {
            yield* seqStore.putEnrollment({
              ...existing,
              status: "stopped",
              nextDueAt: null,
              stopReason: "manual_unenroll",
              updatedAt: yield* DateTime.now,
            });
          }
        }),
      )
      .handle(
        "listEnrollments",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const details = yield* readSequence(params.sequenceId, asCaller);
          const page = yield* automations
            .ListEnrollments(
              {
                sequenceId: details.sequenceId,
                ...(query.status === undefined ? {} : { status: query.status }),
              },
              {
                ...asCaller,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
              },
            )
            .pipe(answer({}));

          return {
            items: page.entries.map(toPublicEnrollment),
            nextCursor: page.cursor,
          };
        }),
      );
  }),
);
