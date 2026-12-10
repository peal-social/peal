import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Endpoint } from "peal-ai/Models";
import type { Aspect } from "peal-domain-assistant/Generation/Brief";
import type { ImageAspect } from "peal-domain-assistant/Request/Asks";
import type { ContentType } from "peal-domain-media/Asset/Format";

/** What a provider made: its bytes and the content type the library keeps them as. */
export interface Made {
  readonly bytes: Uint8Array;
  readonly contentType: ContentType;
}

/** A file a provider is given: a first frame, or the audio a transcript is made of. */
export interface Given {
  readonly bytes: Uint8Array;
  readonly contentType: ContentType;
}

/** What a transcript answered. */
export interface Transcript {
  readonly text: string;
  readonly language: string | null;
}

/**
 * Why a provider made nothing, in the assistant's failure reasons: never
 * what it said, which may quote the prompt, nor its address or the key.
 *
 * - `settingsRefused`: 401 to 404, the workspace's or operator's settings
 *   are wrong (a 402 is an account without credits);
 * - `redirected`: a 3xx, which is never followed;
 * - `unreachable`: 429, 5xx, or the request never left;
 * - `refused`: another 4xx, or a render the provider failed;
 * - `timedOut`: no answer in the time allowed;
 * - `addressRefused`: the outbound guard refused the address;
 * - `unusableAnswer`: an answer with nothing Peal can keep;
 * - `notOffered`: this server has no adapter for the provider's use.
 */
export class MakeFailed extends Schema.TaggedError<MakeFailed, { readonly brand: unique symbol }>()(
  "MakeFailed",
  {
    reason: Schema.Literals([
      "settingsRefused",
      "redirected",
      "unreachable",
      "refused",
      "timedOut",
      "addressRefused",
      "unusableAnswer",
      "notOffered",
    ]),
  },
) {}

/**
 * The outside services that make what the assistant asks for, each on one
 * endpoint (the server's own model, or a workspace's provider with its key
 * opened for the call): images, voice-overs, transcripts, videos, and
 * slideshows rendered from a composer's Edit. Every request goes through
 * the outbound guard, its answer bounded. Nothing of a prompt, a text, an
 * edit, an answer, an address or a key is logged.
 */
export class Makers extends Context.Service<
  Makers,
  {
    /**
     * An image. `direct`: the server's own model, which the operator names and
     * the server calls straight, on a private network too; an image it
     * answers by address is still fetched through the guard.
     */
    readonly draw: (
      endpoint: Endpoint,
      ask: { readonly prompt: string; readonly aspect: ImageAspect },
      options?: { readonly direct?: boolean },
    ) => Effect.Effect<Made, MakeFailed>;
    readonly speak: (
      endpoint: Endpoint,
      ask: { readonly text: string; readonly voice: string | null },
    ) => Effect.Effect<Made, MakeFailed>;
    readonly transcribe: (
      endpoint: Endpoint,
      audio: Given,
    ) => Effect.Effect<Transcript, MakeFailed>;
    readonly film: (
      endpoint: Endpoint,
      ask: {
        readonly prompt: string;
        readonly aspect: Aspect;
        readonly seconds: number | null;
        readonly firstFrame: Given | null;
      },
    ) => Effect.Effect<Made, MakeFailed>;
    /** Renders an Edit whose files are links already, and downloads the video it made. */
    readonly compose: (
      endpoint: Endpoint,
      edit: Schema.JsonObject,
    ) => Effect.Effect<Made, MakeFailed>;
  }
>()("Peal/Assistant/Makers") {}

/** The smallest PNG there is: one transparent pixel. */
export const fakePng = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** A WAV of a tenth of a second of silence, 8 kHz, 8 bits, mono. */
export const fakeWav = (() => {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  // The WAV header's tags are ASCII: a character is a byte.
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  return bytes;
})();

/**
 * Providers that make without asking anyone: what the tests and the local
 * entry run. An image is one transparent pixel, a voice-over a tenth of a
 * second of silence, a transcript says what it was made of, and a video
 * or a slideshow is refused `notOffered` (no fake video is kept: the media
 * probe would refuse one).
 */
export const FakeMakers = Layer.succeed(
  Makers,
  Makers.of({
    draw: () => Effect.succeed({ bytes: fakePng, contentType: "image/png" }),
    speak: () => Effect.succeed({ bytes: fakeWav, contentType: "audio/wav" }),
    transcribe: (_, audio) =>
      Effect.succeed({
        text: `A made-up transcript of ${audio.bytes.byteLength} bytes.`,
        language: "en",
      }),
    film: () => Effect.fail(new MakeFailed({ reason: "notOffered" })),
    compose: () => Effect.fail(new MakeFailed({ reason: "notOffered" })),
  }),
);
