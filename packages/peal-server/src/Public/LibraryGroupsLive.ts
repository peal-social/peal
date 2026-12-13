import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Schema from "effect/Schema";
import {
  ContentRejected,
  IdempotencyKeyReused,
  LimitReached,
  NameInUse,
  OptionsWithoutSocialAccount,
  QueueHasNoRoom,
  QueueNotFound,
  SignatureNotFound,
  SocialAccountSetNotFound,
  TagNotFound,
} from "peal-contract/Errors";
import {
  defaultQueuePreviewCount,
  type SignatureScopeSchema,
  type WriteQueueSchema,
} from "peal-contract/LibraryGroups";
import { PublicApi } from "peal-contract/PublicApi";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueDetails } from "peal-domain-publishing/Queue/CreateQueue.command";
import {
  nextSlotOf,
  type PreviewSlot,
  previewSlotsOf,
} from "peal-domain-publishing/Queue/Queue.aggregate";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import {
  formatLocalDate,
  formatLocalTime,
  wallClockOf,
} from "peal-domain-publishing/Schedule/Week";
import { SetDetails } from "peal-domain-publishing/Set/CreateSocialAccountSet.command";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SignatureDetails } from "peal-domain-publishing/Signature/CreateSignature.command";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { TagDetails } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostAnswers } from "./Answering.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";
import type { ShelfKind } from "./Shelf.ts";
import { defaultQueueOf, shelfOf, shelved } from "./Shelf.ts";

// Queues, tags, signatures and social account sets: the publishing Api's
// commands and cards, in process, as the request's caller.

type Prepared = {
  readonly workspaceId: WorkspaceId;
  readonly idOf: (kind: string) => Effect.Effect<string>;
  readonly options: {
    readonly headers: Headers.Headers;
    readonly consistency: "strong";
    readonly commandId?: string;
  };
};

const prepare = <T>(
  requestHeaders: Headers.Headers,
  headers: { readonly "peal-workspace"?: string; readonly "idempotency-key"?: string },
  operation: string,
  body: T,
) =>
  Effect.gen(function* () {
    const workspaceId = yield* workspaceOf(requestHeaders, headers["peal-workspace"]);
    const keys = yield* idempotency(workspaceId, operation, headers["idempotency-key"], body);

    const prepared: Prepared = {
      workspaceId,
      idOf: keys.idOf,
      options: {
        headers: atSurface("api", requestHeaders),
        consistency: "strong",
        ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
      },
    };
    return prepared;
  });

const saving = {
  NameInUse,
  LimitReached: (rejection: { readonly kind: string; readonly maximum: number }) =>
    LimitReached.make({ kind: rejection.kind, maximum: rejection.maximum }),
} as const;

const queueDetailsOf = (payload: typeof WriteQueueSchema.Type) =>
  decodeWith(Schema.Struct(QueueDetails))({
    name: payload.name,
    week: payload.week.map(({ day, time }) => {
      const [hour, minute] = time.split(":").map(Number);
      return { day, time: { hour, minute } };
    }),
    timeZone: payload.timeZone,
    socialAccountIds: payload.socialAccountIds,
  });

const pad = (value: number) => String(value).padStart(2, "0");

const scopeOf = (scope: typeof SignatureScopeSchema.Type) => {
  if (scope.type === "workspace") return { _tag: "workspace" };
  if (scope.type === "platform") return { _tag: "platform", platform: scope.platform };
  return { _tag: "socialAccount", socialAccountId: scope.socialAccountId };
};

const publicSlotOf = (slot: PreviewSlot) => ({
  at: slot.at,
  date: formatLocalDate(slot.date),
  time: formatLocalTime(slot.time),
  day: slot.day,
  status: slot.status,
  postId: slot.postId,
});

export const QueuesGroupLive = HttpApiBuilder.group(PublicApi, "queues", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    // A command answers what it wrote through `answers` (`Answering.ts`).
    const answers = yield* PostAnswers;

    const readTimetable = Effect.fn(function* (
      id: string,
      headers: Headers.Headers,
      from: typeof publishing = publishing,
    ) {
      const state = yield* from.Timetable.get(QueueId.make(id), {
        headers: atSurface("api", headers),
      }).pipe(answer({ QueueNotFound }));
      if (state === null || state._tag !== "Kept")
        return yield* QueueNotFound.make({ queueId: id });

      return state;
    });
    const read = Effect.fn(function* (
      id: string,
      headers: Headers.Headers,
      from: typeof publishing = publishing,
      knownDefaultQueue?: QueueId | null,
    ) {
      const state = yield* readTimetable(id, headers, from);
      const defaultQueueId =
        knownDefaultQueue !== undefined
          ? knownDefaultQueue
          : yield* defaultQueueOf(state.workspaceId, headers, from);

      return {
        id,
        name: state.name,
        week: state.week.map(({ day, time }) => ({
          day,
          time: `${pad(time.hour)}:${pad(time.minute)}`,
        })),
        timeZone: state.timeZone,
        socialAccountIds: [...state.socialAccountIds],
        isDefault: defaultQueueId === id,
        held: state.held.map(({ at, postId }) => ({ at, postId })),
      };
    });
    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const shelf = yield* shelfOf(workspaceId, request.headers);
          const ids = shelf === null ? [] : shelf.queue;
          const defaultQueueId =
            shelf === null || shelf.defaultQueue === null ? null : QueueId.make(shelf.defaultQueue);
          const items = yield* Effect.forEach(
            ids,
            (id) =>
              read(id, request.headers, publishing, defaultQueueId).pipe(
                Effect.map((item) => [item]),
                Effect.catchTag("QueueNotFound", () => Effect.succeed([])),
              ),
            { concurrency: 8 },
          );

          return { items: items.flat() };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId, idOf, options } = yield* prepare(
            request.headers,
            headers,
            "queues.create",
            payload,
          );
          const rawQueueId = yield* idOf("queue");
          const queueId = QueueId.make(rawQueueId);
          const details = yield* queueDetailsOf(payload);
          yield* publishing
            .CreateQueue(
              { queueId, workspaceId, isDefault: payload.isDefault ?? false, ...details },
              options,
            )
            .pipe(answer({ ...saving, QueueExists: IdempotencyKeyReused }));
          return yield* read(queueId, request.headers, answers).pipe(
            Effect.catchTag("QueueNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* read(params.queueId, request.headers);
        }),
      )
      .handle(
        "replace",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request.headers,
            headers,
            "queues.replace",
            { params, payload },
          );
          const details = yield* queueDetailsOf(payload);
          yield* publishing
            .ChangeQueue(
              {
                queueId: QueueId.make(params.queueId),
                workspaceId,
                isDefault: payload.isDefault ?? false,
                ...details,
              },
              options,
            )
            .pipe(answer({ QueueNotFound, NameInUse }));
          return yield* read(params.queueId, request.headers, answers);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request.headers, headers, "queues.remove", params);
          yield* publishing
            .RemoveQueue({ queueId: QueueId.make(params.queueId) }, options)
            .pipe(answer({ QueueNotFound }));
        }),
      )
      .handle(
        "nextSlot",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const state = yield* readTimetable(params.queueId, request.headers);
          const now = yield* DateTime.now;
          const next = nextSlotOf(state, undefined, now);
          if (next._tag === "None") {
            return yield* QueueHasNoRoom.make({ reason: next.reason });
          }

          const clock = wallClockOf(next.at, state.timeZone);
          return {
            queueId: params.queueId,
            at: next.at,
            date: formatLocalDate(clock.date),
            time: formatLocalTime(clock.time),
            day: clock.day,
            timeZone: state.timeZone,
          };
        }),
      )
      .handle(
        "preview",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const state = yield* readTimetable(params.queueId, request.headers);
          const now = yield* DateTime.now;

          const preview = previewSlotsOf(state, now, query.count ?? defaultQueuePreviewCount);
          return {
            queueId: params.queueId,
            timeZone: state.timeZone,
            slots: preview.slots.map(publicSlotOf),
            free: preview.free.map(publicSlotOf),
            occupied: preview.occupied.map(publicSlotOf),
          };
        }),
      )
      .handle(
        "reshuffle",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request.headers, headers, "queues.reshuffle", params);
          const receipt = yield* publishing
            .ReshuffleQueue({ queueId: QueueId.make(params.queueId) }, options)
            .pipe(answer({ QueueNotFound, QueueHasNoRoom }));
          const queue = yield* read(params.queueId, request.headers, answers);

          return { moved: receipt.reply.moved, queue };
        }),
      );
  }),
);

export const TagsGroupLive = HttpApiBuilder.group(PublicApi, "tags", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    // A command answers what it wrote through `answers` (`Answering.ts`).
    const answers = yield* PostAnswers;

    const read = Effect.fn(function* (
      id: string,
      headers: Headers.Headers,
      from: typeof publishing = publishing,
    ) {
      const state = yield* from.TagCard.get(TagId.make(id), {
        headers: atSurface("api", headers),
      }).pipe(answer({ TagNotFound }));
      if (state === null || state._tag !== "Kept") return yield* TagNotFound.make({ tagId: id });

      return { id, name: state.name, colour: state.colour };
    });
    const details = decodeWith(Schema.Struct(TagDetails));
    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const ids = yield* shelved(workspaceId, "tag" satisfies ShelfKind, request.headers);
          const items = yield* Effect.forEach(
            ids,
            (id) =>
              read(id, request.headers).pipe(
                Effect.map((item) => [item]),
                Effect.catchTag("TagNotFound", () => Effect.succeed([])),
              ),
            { concurrency: 8 },
          );

          return { items: items.flat() };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId, idOf, options } = yield* prepare(
            request.headers,
            headers,
            "tags.create",
            payload,
          );
          const rawTagId = yield* idOf("tag");
          const tagId = TagId.make(rawTagId);
          yield* publishing
            .CreateTag({ tagId, workspaceId, ...(yield* details(payload)) }, options)
            .pipe(answer({ ...saving, TagExists: IdempotencyKeyReused }));
          return yield* read(tagId, request.headers, answers).pipe(
            Effect.catchTag("TagNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* read(params.tagId, request.headers);
        }),
      )
      .handle(
        "replace",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request.headers,
            headers,
            "tags.replace",
            { params, payload },
          );
          yield* publishing
            .ChangeTag(
              { tagId: TagId.make(params.tagId), workspaceId, ...(yield* details(payload)) },
              options,
            )
            .pipe(answer({ TagNotFound, NameInUse }));
          return yield* read(params.tagId, request.headers, answers);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request.headers, headers, "tags.remove", params);
          yield* publishing
            .RemoveTag({ tagId: TagId.make(params.tagId) }, options)
            .pipe(answer({ TagNotFound }));
        }),
      );
  }),
);

export const SignaturesGroupLive = HttpApiBuilder.group(PublicApi, "signatures", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    // A command answers what it wrote through `answers` (`Answering.ts`).
    const answers = yield* PostAnswers;

    const read = Effect.fn(function* (
      id: string,
      headers: Headers.Headers,
      from: typeof publishing = publishing,
    ) {
      const state = yield* from.SignatureCard.get(SignatureId.make(id), {
        headers: atSurface("api", headers),
      }).pipe(answer({ SignatureNotFound }));
      if (state === null || state._tag !== "Kept")
        return yield* SignatureNotFound.make({ signatureId: id });

      const publicScopeOf = (scope: typeof state.scope) => {
        if (scope._tag === "workspace") return { type: "workspace" as const };
        if (scope._tag === "platform")
          return { type: "platform" as const, platform: scope.platform };
        return { type: "socialAccount" as const, socialAccountId: scope.socialAccountId };
      };
      return {
        id,
        name: state.name,
        text: state.text,
        scope: publicScopeOf(state.scope),
      };
    });
    const details = decodeWith(Schema.Struct(SignatureDetails));
    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const ids = yield* shelved(workspaceId, "signature" satisfies ShelfKind, request.headers);
          const items = yield* Effect.forEach(
            ids,
            (id) =>
              read(id, request.headers).pipe(
                Effect.map((item) => [item]),
                Effect.catchTag("SignatureNotFound", () => Effect.succeed([])),
              ),
            { concurrency: 8 },
          );

          return { items: items.flat() };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId, idOf, options } = yield* prepare(
            request.headers,
            headers,
            "signatures.create",
            payload,
          );
          const rawSignatureId = yield* idOf("signature");
          const signatureId = SignatureId.make(rawSignatureId);
          const written = yield* details({
            name: payload.name,
            text: payload.text,
            scope: scopeOf(payload.scope),
          });
          yield* publishing
            .CreateSignature(
              { signatureId, workspaceId, isDefault: payload.isDefault ?? false, ...written },
              options,
            )
            .pipe(answer({ ...saving, SignatureExists: IdempotencyKeyReused }));
          return yield* read(signatureId, request.headers, answers).pipe(
            Effect.catchTag("SignatureNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* read(params.signatureId, request.headers);
        }),
      )
      .handle(
        "replace",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request.headers,
            headers,
            "signatures.replace",
            { params, payload },
          );
          const written = yield* details({
            name: payload.name,
            text: payload.text,
            scope: scopeOf(payload.scope),
          });
          yield* publishing
            .ChangeSignature(
              {
                signatureId: SignatureId.make(params.signatureId),
                workspaceId,
                isDefault: payload.isDefault ?? false,
                ...written,
              },
              options,
            )
            .pipe(answer({ SignatureNotFound, NameInUse }));
          return yield* read(params.signatureId, request.headers, answers);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request.headers, headers, "signatures.remove", params);
          yield* publishing
            .RemoveSignature({ signatureId: SignatureId.make(params.signatureId) }, options)
            .pipe(answer({ SignatureNotFound }));
        }),
      );
  }),
);

const setNotFound = (rejection: { readonly setId: string }) =>
  SocialAccountSetNotFound.make({ socialAccountSetId: rejection.setId });

export const SocialAccountSetsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "socialAccountSets",
  (handlers) =>
    Effect.gen(function* () {
      const publishing = yield* PublishingApi.Client;
      // A command answers what it wrote through `answers` (`Answering.ts`).
      const answers = yield* PostAnswers;

      const read = Effect.fn(function* (
        id: string,
        headers: Headers.Headers,
        from: typeof publishing = publishing,
      ) {
        const state = yield* from.SetCard.get(SocialAccountSetId.make(id), {
          headers: atSurface("api", headers),
        }).pipe(answer({ SocialAccountSetNotFound: setNotFound }));
        if (state === null || state._tag !== "Kept")
          return yield* SocialAccountSetNotFound.make({ socialAccountSetId: id });

        return {
          id,
          name: state.name,
          socialAccountIds: [...state.socialAccountIds],
          options: state.options.map((entry) => ({
            socialAccountId: entry.socialAccountId,
            options: { ...entry.options },
          })),
        };
      });
      const details = decodeWith(Schema.Struct(SetDetails));
      const writing = {
        NameInUse,
        OptionsWithoutSocialAccount,
        ContentRejected: (rejection: { readonly violations: ReadonlyArray<object> }) =>
          ContentRejected.make({
            violations: rejection.violations.map((violation) => ({ ...violation })),
          }),
      } as const;
      return handlers
        .handle(
          "list",
          Effect.fn(function* ({ headers, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const ids = yield* shelved(workspaceId, "set" satisfies ShelfKind, request.headers);
            const items = yield* Effect.forEach(
              ids,
              (id) =>
                read(id, request.headers).pipe(
                  Effect.map((item) => [item]),
                  Effect.catchTag("SocialAccountSetNotFound", () => Effect.succeed([])),
                ),
              { concurrency: 8 },
            );

            return { items: items.flat() };
          }),
        )
        .handle(
          "create",
          Effect.fn(function* ({ headers, payload, request }) {
            const { workspaceId, idOf, options } = yield* prepare(
              request.headers,
              headers,
              "socialAccountSets.create",
              payload,
            );
            const rawSetId = yield* idOf("set");
            const setId = SocialAccountSetId.make(rawSetId);
            const written = yield* details({ ...payload, options: payload.options ?? [] });
            yield* publishing
              .CreateSocialAccountSet({ setId, workspaceId, ...written }, options)
              .pipe(
                answer({ ...saving, ...writing, SocialAccountSetExists: IdempotencyKeyReused }),
              );
            return yield* read(setId, request.headers, answers).pipe(
              Effect.catchTag("SocialAccountSetNotFound", Effect.die),
            );
          }),
        )
        .handle(
          "get",
          Effect.fn(function* ({ headers, params, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            return yield* read(params.socialAccountSetId, request.headers);
          }),
        )
        .handle(
          "replace",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { workspaceId, options } = yield* prepare(
              request.headers,
              headers,
              "socialAccountSets.replace",
              { params, payload },
            );
            const written = yield* details({ ...payload, options: payload.options ?? [] });
            yield* publishing
              .ChangeSocialAccountSet(
                {
                  setId: SocialAccountSetId.make(params.socialAccountSetId),
                  workspaceId,
                  ...written,
                },
                options,
              )
              .pipe(answer({ ...writing, SocialAccountSetNotFound: setNotFound }));
            return yield* read(params.socialAccountSetId, request.headers, answers);
          }),
        )
        .handle(
          "remove",
          Effect.fn(function* ({ headers, params, request }) {
            const { options } = yield* prepare(
              request.headers,
              headers,
              "socialAccountSets.remove",
              params,
            );
            yield* publishing
              .RemoveSocialAccountSet(
                { setId: SocialAccountSetId.make(params.socialAccountSetId) },
                options,
              )
              .pipe(answer({ SocialAccountSetNotFound: setNotFound }));
          }),
        );
    }),
);
