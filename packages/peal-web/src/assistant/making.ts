import { Effect, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import type { ImageAspect } from "peal-domain-assistant/Request/Asks";

import { domainRuntime } from "#api/atoms.ts";
import { callRoute } from "#api/server-route.ts";
import type { RouteRefused } from "#api/server-route.ts";
import { mediaKey } from "#media/atoms.ts";

// Images, voice-overs and transcripts, which the server makes in the
// request (`POST /api/assistant/images`, `/voice-overs`, `/transcriptions`):
// it counts the request (the server's model, or the workspace's own
// provider), asks, and keeps the file in the media library, marked as
// made by AI. A request id of this call's own: the same id asked again is
// refused (`RequestExists`), never made twice.

const Made = Schema.Struct({ assetId: Schema.String });

const Transcribed = Schema.Struct({
  descriptionSaved: Schema.Boolean,
  language: Schema.NullOr(Schema.String),
  text: Schema.String,
});

/** A transcript, and whether it became the file's description. */
export type Transcript = typeof Transcribed.Type;

/** Makes an image into the library, and lists the library again. */
export const makeImage = domainRuntime.fn(
  (input: {
    readonly aspect: ImageAspect;
    readonly prompt: string;
    readonly workspaceId: string;
  }) =>
    callRoute(
      {
        body: {
          aspect: input.aspect,
          prompt: input.prompt,
          requestId: crypto.randomUUID(),
        },
        path: "/api/assistant/images",
        workspaceId: input.workspaceId,
      },
      Made
    ).pipe(Reactivity.mutation([mediaKey(input.workspaceId)]))
);

/** Makes a voice-over into the library, in the voice named or the provider's own. */
export const makeVoiceOver = domainRuntime.fn(
  (input: {
    readonly text: string;
    readonly voice: string | null;
    readonly workspaceId: string;
  }) =>
    callRoute(
      {
        body: {
          requestId: crypto.randomUUID(),
          text: input.text,
          voice: input.voice,
        },
        path: "/api/assistant/voice-overs",
        workspaceId: input.workspaceId,
      },
      Made
    ).pipe(Reactivity.mutation([mediaKey(input.workspaceId)]))
);

/** Transcribes a file of the library, keeping the text as its description when asked. */
export const transcribe = domainRuntime.fn(
  (input: {
    readonly mediaId: string;
    readonly saveAsDescription: boolean;
    readonly workspaceId: string;
  }) =>
    callRoute(
      {
        body: {
          assetId: input.mediaId,
          requestId: crypto.randomUUID(),
          saveAsDescription: input.saveAsDescription,
        },
        path: "/api/assistant/transcriptions",
        workspaceId: input.workspaceId,
      },
      Transcribed
    ).pipe(
      Effect.tap(({ descriptionSaved }) =>
        descriptionSaved
          ? Reactivity.invalidate([mediaKey(input.workspaceId)])
          : Effect.void
      )
    )
);

/** A key of `Assistant.making.errors`. */
export type MakingKey =
  | "busy"
  | "forbidden"
  | "generic"
  | "keyUnreadable"
  | "notAudio"
  | "notFound"
  | "ownLimit"
  | "provider"
  | "quota"
  | "settings"
  | "storage"
  | "tooLong"
  | "unavailable"
  | "voiceNotOffered";

// The routes' refusals, by kind.
const byKind = new Map<string, MakingKey>([
  ["AssistantUnavailable", "unavailable"],
  ["Busy", "busy"],
  ["ImpersonationRefused", "forbidden"],
  ["MediaNotFound", "notFound"],
  ["MissingPermission", "forbidden"],
  ["NotTranscribable", "notAudio"],
  ["OwnLimitReached", "ownLimit"],
  ["QuotaReached", "quota"],
  ["UsageRefused", "quota"],
]);

// Why a provider or the library made nothing, by reason.
const byReason = new Map<string, MakingKey>([
  ["addressRefused", "settings"],
  ["keyUnreadable", "keyUnreadable"],
  ["notOffered", "unavailable"],
  ["redirected", "settings"],
  ["settingsRefused", "settings"],
  ["storageFull", "storage"],
]);

/**
 * The words of a refusal of the routes, as a key of
 * `Assistant.making.errors`: what the server answered (its kind, and the
 * reason a provider failed or an ask was refused), else the generic one.
 */
export const makingErrorKey = (refused: RouteRefused): MakingKey => {
  if (refused.kind === "AskRejected") {
    return refused.reason === "voiceNotOffered" ? "voiceNotOffered" : "tooLong";
  }

  if (refused.kind === "MakingFailed") {
    return byReason.get(refused.reason ?? "") ?? "provider";
  }

  return byKind.get(refused.kind) ?? "generic";
};
