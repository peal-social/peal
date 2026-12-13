import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ImageAspect,
  maxImagePromptLength,
  maxVoiceLength,
  maxVoiceOverTextLength,
} from "peal-domain-assistant/Request/Asks";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { Authenticator } from "../Auth/Authenticator.ts";
import { Making, type MakingRefused } from "./Making.ts";

// The assistant's routes that make a file in the request: an image, a
// voice-over, a transcript. Nothing of a prompt, a text, a transcript or
// a key reaches a log or a span.

const answer = <T>(status: number, body: T) => HttpServerResponse.jsonUnsafe(body, { status });

/** A request id of the caller's: one file per id, so a retry is counted once. */
const RequestId = Schema.String.check(Schema.isPattern(/^[\w.:-]{8,128}$/u));

const ImageBody = Schema.Struct({
  requestId: RequestId,
  prompt: Schema.String.check(Schema.isMaxLength(maxImagePromptLength * 2)),
  aspect: ImageAspect,
});
const VoiceOverBody = Schema.Struct({
  requestId: RequestId,
  text: Schema.String.check(Schema.isMaxLength(maxVoiceOverTextLength * 2)),
  voice: Schema.NullOr(Schema.String.check(Schema.isMaxLength(maxVoiceLength * 2))),
});
const TranscriptBody = Schema.Struct({
  requestId: RequestId,
  assetId: MediaAssetId,
  saveAsDescription: Schema.Boolean,
});

const refusalStatus = new Map<string, number>([
  ["Unauthorized", 401],
  ["WorkspaceNotFound", 404],
  ["SecondStepRequired", 403],
  ["MissingPermission", 403],
  ["ImpersonationRefused", 403],
]);

/** The route: the body decoded, the member signed in judged, then `run`, its refusal answered with its status. */
const route = <T, A>(
  decode: (text: string) => Option.Option<T>,
  run: (
    making: Making["Service"],
    actor: Parameters<Making["Service"]["image"]>[0],
    value: T,
  ) => Effect.Effect<A, MakingRefused>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const text = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
    const decoded = decode(text);
    if (Option.isNone(decoded)) return answer(400, { _tag: "BadRequest" });
    const authenticator = yield* Authenticator;
    const actor = yield* authenticator
      .authenticate(request.headers, { write: true })
      .pipe(Effect.result);
    if (actor._tag === "Failure")
      return answer(refusalStatus.get(actor.failure._tag) ?? 403, { _tag: actor.failure._tag });
    const making = yield* Making;
    return yield* run(making, actor.success, decoded.value).pipe(
      Effect.map((made) => answer(200, made)),
      Effect.catchTag("MakingRefused", ({ status, refusal }) =>
        Effect.succeed(answer(status, refusal)),
      ),
    );
  });

/**
 * `POST /api/assistant/images` with `Peal-Workspace`, `{ requestId, prompt,
 * aspect }`: an image made by the server's model or the workspace's own
 * provider, kept in the workspace's media (`assistant:use` and
 * `media:upload`). 200 `{ assetId }`.
 */
const image = route(
  Schema.decodeUnknownOption(Schema.fromJsonString(ImageBody)),
  (making, actor, ask) => making.image(actor, ask),
);

/**
 * `POST /api/assistant/voice-overs`, `{ requestId, text, voice }`: a
 * voice-over by the workspace's own speech provider, kept in its media.
 * 200 `{ assetId }`.
 */
const voiceOver = route(
  Schema.decodeUnknownOption(Schema.fromJsonString(VoiceOverBody)),
  (making, actor, ask) => making.voiceOver(actor, ask),
);

/**
 * `POST /api/assistant/transcriptions`, `{ requestId, assetId,
 * saveAsDescription }`: a ready audio or video file of the workspace
 * transcribed by its own provider (`assistant:use` and `media:read`, and
 * `media:upload` to keep it as the file's description). 200 `{ text,
 * language, descriptionSaved }`.
 */
const transcript = route(
  Schema.decodeUnknownOption(Schema.fromJsonString(TranscriptBody)),
  (making, actor, ask) => making.transcript(actor, ask),
);

/**
 * The routes, over the `Making` service and the `Authenticator`, read once
 * when they are built and given to each handler.
 */
export const MakingRoutes = Layer.unwrap(
  Effect.map(Effect.context<Authenticator | Making>(), (context) =>
    HttpRouter.addAll([
      HttpRouter.route("POST", "/api/assistant/images", image.pipe(Effect.provide(context))),
      HttpRouter.route(
        "POST",
        "/api/assistant/voice-overs",
        voiceOver.pipe(Effect.provide(context)),
      ),
      HttpRouter.route(
        "POST",
        "/api/assistant/transcriptions",
        transcript.pipe(Effect.provide(context)),
      ),
    ]),
  ),
);
