import * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Endpoint } from "peal-ai/Models";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import type { Use } from "peal-domain-assistant/Provider/Catalogue";
import {
  type ImageAspect,
  keptAsDescription,
  maxTranscriptionBytes,
  problemOfImage,
  problemOfVoiceOver,
} from "peal-domain-assistant/Request/Asks";
import type { Outcome, Source } from "peal-domain-assistant/Request/Regime";
import { RequestId } from "peal-domain-assistant/Request/Request.id";
import type { Actor } from "peal-domain-shared/Actor";
import { type CalendarDay, calendarDayOf } from "peal-domain-shared/CalendarDay";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ActingSession, actingAs } from "./ActingAs.ts";
import { type FileFailure, GeneratedFiles } from "./GeneratedFiles.ts";
import { type Made, type MakeFailed, Makers, type Transcript } from "./Makers.ts";
import { ProviderKeys } from "./ProviderKeys.ts";
import { speechAdapters, transcriptionAdapters } from "./Providers.ts";
import { ServerModels } from "./ServerModels.ts";

/**
 * Why the assistant made nothing: a refusal's tag and fields, as the
 * route answers it, and its HTTP status. Never what a provider said.
 */
export class MakingRefused extends Schema.TaggedError<
  MakingRefused,
  { readonly brand: unique symbol }
>()("MakingRefused", {
  status: Schema.Finite,
  refusal: Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
}) {}

const refuse = (status: number, refusal: MakingRefused["refusal"]) =>
  new MakingRefused({ status, refusal });

/** The status a rejection of `OpenRequest` is answered with. */
const openStatus = new Map<string, number>([
  ["MissingPermission", 403],
  ["ImpersonationRefused", 403],
  ["RequestExists", 409],
  ["ProviderChanged", 409],
  ["AssistantUnavailable", 503],
  ["QuotaReached", 429],
  ["OwnLimitReached", 429],
  ["Busy", 429],
  ["UsageRefused", 402],
]);

/** A transcript: what it says, its language when the provider named one, and whether it became the file's description. */
export interface TranscriptAnswer {
  readonly text: string;
  readonly language: string | null;
  readonly descriptionSaved: boolean;
}

/**
 * Images, voice-overs and transcripts, each made in the request that asks
 * for it, as the member who asked: the assistant's `OpenRequest` counts it
 * before anything is asked (an image of the server's model five of the
 * pool's day or one of billing's month, a workspace's own provider one of
 * its 50 a day) and names who answers; the provider is asked with its key
 * opened for the call alone; what it made is kept in the workspace's
 * media, marked as made by AI; `CloseRequest` says how it ended (given
 * back when the provider never ran it, counted otherwise). The server's
 * model never answers in a workspace's provider's place.
 */
export class Making extends Context.Service<
  Making,
  {
    readonly image: (
      actor: Actor,
      ask: { readonly requestId: string; readonly prompt: string; readonly aspect: ImageAspect },
    ) => Effect.Effect<{ readonly assetId: MediaAssetId }, MakingRefused>;
    readonly voiceOver: (
      actor: Actor,
      ask: { readonly requestId: string; readonly text: string; readonly voice: string | null },
    ) => Effect.Effect<{ readonly assetId: MediaAssetId }, MakingRefused>;
    readonly transcript: (
      actor: Actor,
      ask: {
        readonly requestId: string;
        readonly assetId: MediaAssetId;
        readonly saveAsDescription: boolean;
      },
    ) => Effect.Effect<TranscriptAnswer, MakingRefused>;
  }
>()("Peal/Assistant/Making") {}

/** How a call ended once its request was open: what it made, or how the request closes and why. */
type Ended<A> =
  | { readonly _tag: "Made"; readonly value: A }
  | { readonly _tag: "Refused"; readonly outcome: Outcome; readonly refused: MakingRefused };

const made = <A>(value: A): Ended<A> => ({ _tag: "Made", value });
const stopped = <A>(outcome: Outcome, refused: MakingRefused): Ended<A> => ({
  _tag: "Refused",
  outcome,
  refused,
});

/** How a provider's failure closes its request: given back when it never ran the request, counted otherwise. */
const outcomeOf = (reason: MakeFailed["reason"]): Outcome =>
  reason === "unreachable" || reason === "addressRefused" || reason === "notOffered"
    ? "unreachable"
    : "failed";

/** How a file the library would not keep closes its request: given back when the library refused room, counted otherwise. */
const fileOutcomeOf = (failure: FileFailure): Outcome =>
  failure === "unusableAnswer" ? "failed" : "unreachable";

const fileStatus = (failure: FileFailure) => {
  if (failure === "storageFull") return 413;
  if (failure === "mediaUnavailable") return 404;
  return 502;
};

const providerFailed = <A>(failure: MakeFailed): Ended<A> =>
  stopped(
    outcomeOf(failure.reason),
    refuse(failure.reason === "notOffered" ? 409 : 502, {
      _tag: "MakingFailed",
      reason: failure.reason,
    }),
  );

const notOffered = <A>(): Ended<A> =>
  stopped("unreachable", refuse(409, { _tag: "MakingFailed", reason: "notOffered" }));

/** The service over the assistant's internal client (called in process, its actor named per call). */
const MakingOverClient = Layer.effect(
  Making,
  Effect.gen(function* () {
    const assistant = yield* AssistantInternalApi.client;
    const keys = yield* ProviderKeys;
    const models = yield* ServerModels;
    const makers = yield* Makers;
    const files = yield* GeneratedFiles;

    /**
     * Opens the request, finds who answers it, runs `make` on that endpoint,
     * and closes the request with how it ended, a defect included.
     */
    const counted = <A>(
      actor: Actor,
      workspaceId: WorkspaceId,
      requestId: string,
      use: Use,
      make: (endpoint: Endpoint, source: Source) => Effect.Effect<Ended<A>>,
    ) =>
      Effect.gen(function* () {
        const id = RequestId.make(requestId);
        const headers = yield* actingAs(actor);
        const ask = (poolId: WorkspaceId, day: CalendarDay) =>
          assistant.OpenRequest(
            { requestId: id, workspaceId, poolId, day, use },
            // No command id of the caller's: the same request id asked again is `RequestExists`, never asked twice.
            { headers, consistency: "strong" },
          );
        const now = yield* DateTime.now;
        const opened = yield* ask(workspaceId, calendarDayOf(now)).pipe(
          Effect.catchTag("Outdated", ({ poolId, day }) => ask(poolId as WorkspaceId, day)),
          Effect.mapError((rejection: { readonly _tag: string }) =>
            refuse(openStatus.get(rejection._tag) ?? 503, { ...rejection, _tag: rejection._tag }),
          ),
        );
        const close = (outcome: Outcome) =>
          assistant
            .CloseRequest(
              { requestId: id, outcome: outcome === "expired" ? "failed" : outcome },
              { headers, commandId: `close:${requestId}`, consistency: "strong" },
            )
            .pipe(Effect.orDie, Effect.asVoid);
        const source = opened.reply.source;
        let endpoint: Option.Option<Endpoint>;
        if (source._tag === "Server") {
          endpoint = use === "image" ? models.image : Option.none();
        } else {
          const openedKey = yield* keys.open(
            workspaceId,
            source.provider,
            source.address,
            source.keyGeneration,
          );
          endpoint = Option.map(openedKey, (key): Endpoint => ({
            provider: source.provider,
            address: source.address,
            model: source.model,
            key,
          }));
        }
        if (Option.isNone(endpoint)) {
          yield* close("unreachable");
          return yield* source._tag === "Server"
            ? refuse(503, { _tag: "AssistantUnavailable", use })
            : refuse(409, { _tag: "MakingFailed", reason: "keyUnreadable" });
        }
        const exit = yield* Effect.exit(make(endpoint.value, source));
        if (Exit.isFailure(exit)) {
          yield* close("failed");
          return yield* Effect.die(exit.cause);
        }
        const ended = exit.value;
        if (ended._tag === "Refused") {
          yield* close(ended.outcome);
          return yield* ended.refused;
        }
        yield* close("produced");

        return ended.value;
      });

    const memberIn = (actor: Actor, permission: string) =>
      actor._tag === "Member" && actor.permissions.includes(permission)
        ? Effect.succeed(actor.workspaceId)
        : Effect.fail(refuse(403, { _tag: "MissingPermission", permission }));

    /** What a provider made, kept as the member's file; or how the request closes and why. */
    const kept = (actor: Actor, making: Effect.Effect<Made, MakeFailed>, fileName: string) =>
      making.pipe(
        Effect.mapError((failure) => providerFailed<{ readonly assetId: MediaAssetId }>(failure)),
        Effect.flatMap((file) =>
          files
            .keep(actor, file, fileName)
            .pipe(
              Effect.mapError((failure) =>
                stopped<{ readonly assetId: MediaAssetId }>(
                  fileOutcomeOf(failure),
                  refuse(fileStatus(failure), { _tag: "MakingFailed", reason: failure }),
                ),
              ),
            ),
        ),
        Effect.match({ onSuccess: (assetId) => made({ assetId }), onFailure: (ended) => ended }),
      );

    return Making.of({
      image: (actor, { requestId, prompt, aspect }) =>
        Effect.gen(function* () {
          const problem = problemOfImage(prompt);
          if (problem !== undefined)
            return yield* refuse(422, { _tag: "AskRejected", reason: problem });
          const workspaceId = yield* memberIn(actor, "media:upload");
          return yield* counted(actor, workspaceId, requestId, "image", (endpoint, source) =>
            kept(
              actor,
              makers.draw(
                endpoint,
                { prompt: prompt.trim(), aspect },
                { direct: source._tag === "Server" },
              ),
              "image",
            ),
          );
        }),
      voiceOver: (actor, { requestId, text, voice }) =>
        Effect.gen(function* () {
          const problem = problemOfVoiceOver(text, null, "openai");
          if (problem !== undefined)
            return yield* refuse(422, { _tag: "AskRejected", reason: problem });
          const workspaceId = yield* memberIn(actor, "media:upload");
          return yield* counted(actor, workspaceId, requestId, "speech", (endpoint) => {
            if (!speechAdapters.has(endpoint.provider))
              return Effect.succeed(notOffered<{ readonly assetId: MediaAssetId }>());
            const voiced = problemOfVoiceOver(text, voice, endpoint.provider);
            if (voiced !== undefined) {
              return Effect.succeed(
                stopped<{ readonly assetId: MediaAssetId }>(
                  "unreachable",
                  refuse(422, { _tag: "AskRejected", reason: voiced }),
                ),
              );
            }
            return kept(actor, makers.speak(endpoint, { text: text.trim(), voice }), "voice-over");
          });
        }),
      transcript: (actor, { requestId, assetId, saveAsDescription }) =>
        Effect.gen(function* () {
          const workspaceId = yield* memberIn(actor, "media:read");
          if (saveAsDescription) yield* memberIn(actor, "media:upload");
          const file = yield* files
            .ready(actor, assetId)
            .pipe(
              Effect.mapError((failure) =>
                refuse(fileStatus(failure), { _tag: "MediaNotFound", assetId }),
              ),
            );
          if (
            (file.kind !== "audio" && file.kind !== "video") ||
            file.byteSize > maxTranscriptionBytes
          ) {
            return yield* refuse(422, { _tag: "NotTranscribable", assetId });
          }
          const transcript = yield* counted<Transcript>(
            actor,
            workspaceId,
            requestId,
            "transcription",
            (endpoint) =>
              Effect.gen(function* () {
                if (!transcriptionAdapters.has(endpoint.provider)) return notOffered<Transcript>();
                const bytes = yield* files
                  .read(actor, file, maxTranscriptionBytes)
                  .pipe(Effect.option);
                if (Option.isNone(bytes))
                  return stopped<Transcript>(
                    "unreachable",
                    refuse(404, { _tag: "MediaNotFound", assetId }),
                  );
                return yield* makers
                  .transcribe(endpoint, { bytes: bytes.value, contentType: file.contentType })
                  .pipe(
                    Effect.match({
                      onSuccess: (value) => made(value),
                      onFailure: (failure) => providerFailed<Transcript>(failure),
                    }),
                  );
              }),
          );
          const save = keptAsDescription(saveAsDescription, transcript.text);
          const descriptionSaved = save
            ? yield* files.describe(actor, assetId, transcript.text.trim())
            : false;

          return {
            text: transcript.text,
            language: transcript.language,
            descriptionSaved,
          } satisfies TranscriptAnswer;
        }),
    });
  }),
);

/**
 * The service over the assistant hosted in `assistant` (the same Layer
 * value the server built, so built once with it), its internal Api called
 * in process through {@link ActingSession}, as each route's member.
 */
export const makingOver = <A, E, R>(assistant: Layer.Layer<A, E, R>) =>
  MakingOverClient.pipe(
    Layer.provide(Domain.protocolInProcess(AssistantInternalApi)),
    Layer.provide(Layer.merge(assistant, ActingSession)),
  );
