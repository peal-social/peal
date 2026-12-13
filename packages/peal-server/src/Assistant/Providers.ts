import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Endpoint } from "peal-ai/Models";
import { homeOf } from "peal-domain-assistant/Provider/Catalogue";
import type { ImageAspect } from "peal-domain-assistant/Request/Asks";
import {
  type ContentType,
  contentTypeOf,
  formats,
  maxByteSize,
} from "peal-domain-media/Asset/Format";
import { OutboundTimedOut, PublicHttp } from "../Outbound/PublicHttp.ts";
import { type Method, TransportFailed } from "../Outbound/Transport.ts";
import { randomUuid } from "../RandomIds.ts";
import { type Given, type Made, MakeFailed, Makers, type Transcript } from "./Makers.ts";

// The providers' APIs, each as its own reference documents it (read
// November 2026), reached through the guarded client alone. Each was
// proved against a fake built from those requests and answers
// (`test/Assistant/Providers.test.ts`): none has called a real provider.

const mebibyte = 1024 * 1024;

/** The largest answer read: a JSON answer that carries an image in base64, or a file. */
const limits = {
  json: mebibyte,
  image: 32 * mebibyte,
  audio: 48 * mebibyte,
  video: 200 * mebibyte,
  transcript: 2 * mebibyte,
} as const;

/** How long a call is waited for: an image, a voice-over or a transcript in the request; a video or a render in its job. */
export const callTimeouts = {
  answer: Duration.seconds(90),
  film: Duration.minutes(15),
  compose: Duration.minutes(20),
} as const;

const failed = (reason: MakeFailed["reason"]) => new MakeFailed({ reason });

/** A status that is not a success, as a failure reason. */
export const reasonOfStatus = (status: number): MakeFailed["reason"] => {
  if (status >= 300 && status < 400) return "redirected";
  if (status >= 401 && status <= 404) return "settingsRefused";
  if (status === 429 || status >= 500) return "unreachable";
  return "refused";
};

interface Asked {
  readonly url: string;
  readonly method?: Method;
  readonly headers?: Readonly<Record<string, string>>;
  readonly json?: Schema.Json;
  readonly body?: { readonly bytes: Uint8Array; readonly contentType: string };
  readonly maxBytes: number;
  readonly timeout?: Duration.Input;
}

/** One request through the guard; a success's answer, or why it failed. */
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

const send = (http: PublicHttp["Service"], asked: Asked) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({
      try: () => new URL(asked.url),
      catch: () => failed("addressRefused"),
    });
    let body: Uint8Array | null;
    if (asked.json !== undefined) {
      const encodedJson = yield* encodeJson(asked.json).pipe(Effect.orDie);
      body = new TextEncoder().encode(encodedJson);
    } else {
      body = asked.body?.bytes ?? null;
    }
    const contentType = asked.json !== undefined ? "application/json" : asked.body?.contentType;
    const answer = yield* http
      .send({
        url,
        method: asked.method ?? (body === null ? "GET" : "POST"),
        headers: {
          accept: "*/*",
          ...(contentType === undefined ? {} : { "content-type": contentType }),
          ...asked.headers,
        },
        body,
        maxBytes: asked.maxBytes + 1,
        timeout: asked.timeout ?? callTimeouts.answer,
      })
      .pipe(
        Effect.catchTags({
          OutboundRefused: () => Effect.fail(failed("addressRefused")),
          TransportFailed: () => Effect.fail(failed("unreachable")),
          OutboundTimedOut: () => Effect.fail(failed("timedOut")),
        }),
      );
    if (answer.status < 200 || answer.status >= 300)
      return yield* failed(reasonOfStatus(answer.status));
    if (answer.overflowed || answer.body.byteLength > asked.maxBytes)
      return yield* failed("unusableAnswer");

    return answer;
  });

/** The answer's body read as JSON, decoded with `schema`. */
const readJson = <S extends Schema.Top>(schema: S, bytes: Uint8Array) =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(new TextDecoder().decode(bytes)).pipe(
    Effect.mapError(() => failed("unusableAnswer")),
  );

/** The file kept from bytes a provider sent: a type the library keeps, of the kind asked for. */
const madeOf = (
  bytes: Uint8Array,
  named: string | undefined,
  kind: "image" | "audio" | "video",
  fallback: ContentType,
) => {
  const contentType = named === undefined || named === "" ? fallback : contentTypeOf(named);
  if (contentType === undefined || formats[contentType].kind !== kind || bytes.byteLength === 0) {
    return Effect.fail(failed("unusableAnswer"));
  }
  if (bytes.byteLength > maxByteSize[kind]) return Effect.fail(failed("unusableAnswer"));
  return Effect.succeed<Made>({ bytes, contentType });
};

const bearer = (endpoint: Endpoint) => ({
  authorization: `Bearer ${Redacted.value(endpoint.key)}`,
});
const googleKey = (endpoint: Endpoint) => ({ "x-goog-api-key": Redacted.value(endpoint.key) });

/** Where a provider's OpenAI-compatible APIs are: Google's under `/openai` on its own address. */
const compatibleBase = (endpoint: Endpoint): string =>
  endpoint.provider === "google" && endpoint.address === homeOf.google
    ? `${endpoint.address}/openai`
    : endpoint.address;

const decodeBase64 = (encoded: string) =>
  Effect.mapError(Effect.fromResult(Base64.decode(encoded)), () => failed("unusableAnswer"));

/**
 * The client for the server's own model, which the operator names in its
 * settings (`PEAL_AI_IMAGE_BASE_URL`): reached straight through the fetch
 * `HttpClient`, a private network included, as the docs say; no redirect is
 * followed, the answer is read up to `maxBytes`, and nothing reaches a span
 * or a trace header.
 */
const directHttp: PublicHttp["Service"] = {
  send: ({ url, method, headers, body, maxBytes, timeout }) =>
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      // The body first, then the headers as given: the body sets no content type of its own.
      const request = HttpClientRequest.make(method)(url).pipe(
        HttpClientRequest.setBody(
          body === null ? HttpBody.empty : HttpBody.raw(Uint8Array.from(body)),
        ),
        HttpClientRequest.setHeaders(headers),
      );
      const answer = yield* client.execute(request);
      const buffer = yield* answer.arrayBuffer;
      const bytes = new Uint8Array(buffer);

      return {
        status: answer.status,
        headers: { ...answer.headers },
        body: bytes.subarray(0, maxBytes),
        overflowed: bytes.byteLength > maxBytes,
      };
    }).pipe(
      Effect.mapError(() => new TransportFailed()),
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.withTracerEnabled(false),
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.fail(new OutboundTimedOut()),
      }),
    ),
};

// Images ---------------------------------------------------------------

/** The pixels asked for each aspect, as the images API names a size. */
const sizes = {
  square: "1024x1024",
  landscape: "1536x1024",
  portrait: "1024x1536",
} satisfies Record<ImageAspect, string>;

/** fal's names of the same shapes. */
const falSizes = {
  square: "square_hd",
  landscape: "landscape_16_9",
  portrait: "portrait_16_9",
} satisfies Record<ImageAspect, string>;

const ImagesAnswer = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      b64_json: Schema.String.pipe(Schema.NullOr, Schema.optional),
      url: Schema.String.pipe(Schema.NullOr, Schema.optional),
    }),
  ),
});

const FalImages = Schema.Struct({
  images: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      content_type: Schema.String.pipe(Schema.NullOr, Schema.optional),
    }),
  ),
});

/** Bytes a provider's answer links to, fetched without its key, through the guard. */
const download = (
  http: PublicHttp["Service"],
  url: string,
  maxBytes: number,
  headers: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    if (!url.startsWith("https://")) return yield* failed("unusableAnswer");
    const answer = yield* send(http, { url, headers, maxBytes });

    return {
      bytes: answer.body,
      contentType: answer.headers["content-type"]?.split(";")[0]?.trim(),
    };
  });

const draw = (
  api: PublicHttp["Service"],
  http: PublicHttp["Service"],
  endpoint: Endpoint,
  prompt: string,
  aspect: ImageAspect,
) =>
  Effect.gen(function* () {
    if (endpoint.provider === "fal") {
      const answer = yield* send(api, {
        url: `${endpoint.address}/${endpoint.model}`,
        headers: { authorization: `Key ${Redacted.value(endpoint.key)}` },
        json: { prompt, image_size: falSizes[aspect], num_images: 1 },
        maxBytes: limits.json,
      });
      const first = (yield* readJson(FalImages, answer.body)).images[0];
      if (first === undefined) return yield* failed("unusableAnswer");
      const fetched = yield* download(http, first.url, maxByteSize.image);
      return yield* madeOf(
        fetched.bytes,
        fetched.contentType ?? first.content_type ?? undefined,
        "image",
        "image/png",
      );
    }
    // OpenAI's images API, which xAI, Together AI, Google (under `/openai`) and any compatible endpoint serve.
    const imageShape = (provider: typeof endpoint.provider) => {
      if (provider === "xai") return { response_format: "b64_json" };
      if (provider === "togetherai") {
        return {
          width: Number(sizes[aspect].split("x")[0]),
          height: Number(sizes[aspect].split("x")[1]),
          response_format: "base64",
        };
      }
      if (provider === "google") return { size: sizes[aspect], response_format: "b64_json" };
      return { size: sizes[aspect] };
    };
    const shape = imageShape(endpoint.provider);
    const answer = yield* send(api, {
      url: `${compatibleBase(endpoint)}/images/generations`,
      headers: bearer(endpoint),
      json: { model: endpoint.model, prompt, n: 1, ...shape },
      maxBytes: limits.image,
    });
    const first = (yield* readJson(ImagesAnswer, answer.body)).data[0];
    if (first === undefined) return yield* failed("unusableAnswer");
    if (Predicate.isString(first.b64_json)) {
      const bytes = yield* decodeBase64(first.b64_json);
      // Base64 names no type: only bytes that read as an image are kept.
      return yield* madeOf(bytes, sniffImage(bytes) ?? "unknown", "image", "image/png");
    }
    if (Predicate.isString(first.url)) {
      const fetched = yield* download(http, first.url, maxByteSize.image);
      return yield* madeOf(
        fetched.bytes,
        fetched.contentType ?? sniffImage(fetched.bytes) ?? "unknown",
        "image",
        "image/png",
      );
    }
    return yield* failed("unusableAnswer");
  });

/** An image's type by its first bytes: base64 answers name none. */
const sniffImage = (bytes: Uint8Array): ContentType | undefined => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  return undefined;
};

// Voice-overs and transcripts -------------------------------------------

/** A voice the provider has when none is named: OpenAI's `alloy`, Google's `Kore`, ElevenLabs' `Rachel`. */
const defaultVoices = {
  openai: "alloy",
  google: "Kore",
  elevenlabs: "21m00Tcm4TlvDq8ikWAM",
} as const;

/** The providers this server makes voice-overs with; the others of the catalogue are `notOffered` here. */
export const speechAdapters: ReadonlySet<string> = new Set(["openai", "google", "elevenlabs"]);

/** The providers this server transcribes with. */
export const transcriptionAdapters: ReadonlySet<string> = new Set([
  "openai",
  "groq",
  "mistral",
  "elevenlabs",
]);

const GoogleAudio = Schema.Struct({
  candidates: Schema.Array(
    Schema.Struct({
      content: Schema.Struct({
        parts: Schema.Array(
          Schema.Struct({ inlineData: Schema.optional(Schema.Struct({ data: Schema.String })) }),
        ),
      }),
    }),
  ),
});

/** Raw 16-bit little-endian mono PCM at `rate`, in a WAV file. */
export const wavOf = (pcm: Uint8Array, rate: number): Uint8Array => {
  const bytes = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(bytes.buffer);
  // The WAV header's tags are ASCII: a character is a byte.
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  bytes.set(pcm, 44);
  return bytes;
};

const speak = (
  http: PublicHttp["Service"],
  endpoint: Endpoint,
  text: string,
  voice: string | null,
) =>
  Match.value(endpoint.provider).pipe(
    Match.literals({
      openai: () =>
        send(http, {
          url: `${endpoint.address}/audio/speech`,
          headers: bearer(endpoint),
          json: {
            model: endpoint.model,
            input: text,
            voice: voice ?? defaultVoices.openai,
            response_format: "mp3",
          },
          maxBytes: limits.audio,
        }).pipe(
          Effect.flatMap((answer) =>
            madeOf(
              answer.body,
              answer.headers["content-type"]?.split(";")[0],
              "audio",
              "audio/mpeg",
            ),
          ),
        ),
      elevenlabs: () => {
        const voiceId = encodeURIComponent(voice ?? defaultVoices.elevenlabs);
        return send(http, {
          url: `${endpoint.address}/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
          headers: { "xi-api-key": Redacted.value(endpoint.key) },
          json: { text, model_id: endpoint.model },
          maxBytes: limits.audio,
        }).pipe(
          Effect.flatMap((answer) => madeOf(answer.body, "audio/mpeg", "audio", "audio/mpeg")),
        );
      },
      google: () =>
        Effect.gen(function* () {
          const answer = yield* send(http, {
            url: `${endpoint.address}/models/${encodeURIComponent(endpoint.model)}:generateContent`,
            headers: googleKey(endpoint),
            json: {
              contents: [{ parts: [{ text }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: voice ?? defaultVoices.google },
                  },
                },
              },
            },
            maxBytes: limits.audio,
          });
          const decoded = yield* readJson(GoogleAudio, answer.body);
          const data = decoded.candidates[0]?.content.parts.find(
            (part) => part.inlineData !== undefined,
          )?.inlineData?.data;
          if (data === undefined) return yield* failed("unusableAnswer");
          // Google answers 24 kHz 16-bit mono PCM, with no header.
          const pcm = yield* decodeBase64(data);

          return yield* madeOf(wavOf(pcm, 24_000), "audio/wav", "audio", "audio/wav");
        }),
    }),
    Match.orElse(() => Effect.fail(failed("notOffered"))),
  );

/** One `multipart/form-data` body: text fields, then the file. */
export const multipartOf = Effect.fn(function* (
  fields: Readonly<Record<string, string>>,
  file: { readonly name: string; readonly fileName: string; readonly given: Given },
) {
  const boundary = `peal-${yield* randomUuid}`;

  const encoder = new TextEncoder();
  const head = [
    ...Object.entries(fields).map(
      ([name, value]) =>
        `--${boundary}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    ),
    `--${boundary}\r\ncontent-disposition: form-data; name="${file.name}"; filename="${file.fileName}"\r\ncontent-type: ${file.given.contentType}\r\n\r\n`,
  ].join("");
  const tail = `\r\n--${boundary}--\r\n`;
  const parts = [encoder.encode(head), file.given.bytes, encoder.encode(tail)];
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return { bytes, contentType: `multipart/form-data; boundary=${boundary}` };
});

const OpenAiTranscript = Schema.Struct({
  text: Schema.String,
  language: Schema.String.pipe(Schema.NullOr, Schema.optional),
});
const ElevenLabsTranscript = Schema.Struct({
  text: Schema.String,
  language_code: Schema.String.pipe(Schema.NullOr, Schema.optional),
});

const transcribe = (http: PublicHttp["Service"], endpoint: Endpoint, audio: Given) =>
  Effect.gen(function* () {
    const fileName = `audio.${formats[audio.contentType].extension}`;
    if (endpoint.provider === "elevenlabs") {
      const answer = yield* send(http, {
        url: `${endpoint.address}/v1/speech-to-text`,
        headers: { "xi-api-key": Redacted.value(endpoint.key) },
        body: yield* multipartOf(
          { model_id: endpoint.model },
          { name: "file", fileName, given: audio },
        ),
        maxBytes: limits.transcript,
      });
      const read = yield* readJson(ElevenLabsTranscript, answer.body);
      return { text: read.text, language: read.language_code ?? null } satisfies Transcript;
    }
    if (!transcriptionAdapters.has(endpoint.provider)) return yield* failed("notOffered");
    // OpenAI's transcriptions API, which Groq and Mistral serve too.
    const answer = yield* send(http, {
      url: `${endpoint.address}/audio/transcriptions`,
      headers: bearer(endpoint),
      body: yield* multipartOf(
        { model: endpoint.model, response_format: "json" },
        { name: "file", fileName, given: audio },
      ),
      maxBytes: limits.transcript,
    });
    const read = yield* readJson(OpenAiTranscript, answer.body);

    return { text: read.text, language: read.language ?? null } satisfies Transcript;
  });

// Videos -----------------------------------------------------------------

const VeoStarted = Schema.Struct({ name: Schema.String });
const VeoOperation = Schema.Struct({
  done: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.Unknown),
  response: Schema.optional(
    Schema.Struct({
      generateVideoResponse: Schema.optional(
        Schema.Struct({
          generatedSamples: Schema.Struct({
            video: Schema.optional(Schema.Struct({ uri: Schema.String })),
          }).pipe(Schema.Array, Schema.optional),
        }),
      ),
    }),
  ),
});

/** Polls `step` every `every` until it answers a value, within `within`. */
const pollUntil = <A>(
  step: Effect.Effect<Option.Option<A>, MakeFailed>,
  every: Duration.Input,
  within: Duration.Input,
) =>
  Effect.gen(function* () {
    let failures = 0;
    for (;;) {
      yield* Effect.sleep(every);
      // A poll that fails for now is borne, three in a row at most.
      const result = yield* Effect.result(step);
      if (result._tag === "Success") {
        failures = 0;
        if (Option.isSome(result.success)) return result.success.value;
      } else if (result.failure.reason !== "unreachable" || ++failures >= 3) {
        return yield* result.failure;
      }
    }
  }).pipe(
    Effect.timeoutOrElse({ duration: within, orElse: () => Effect.fail(failed("timedOut")) }),
  );

const film = (
  http: PublicHttp["Service"],
  endpoint: Endpoint,
  ask: Parameters<Makers["Service"]["film"]>[1],
  every: Duration.Input,
) =>
  Effect.gen(function* () {
    if (endpoint.provider !== "google") return yield* failed("notOffered");
    // Gemini's Veo: a long-running prediction, then its operation read until it is done.
    const image =
      ask.firstFrame === null
        ? {}
        : {
            image: {
              bytesBase64Encoded: Base64.encode(ask.firstFrame.bytes),
              mimeType: ask.firstFrame.contentType,
            },
          };
    const started = yield* send(http, {
      url: `${endpoint.address}/models/${encodeURIComponent(endpoint.model)}:predictLongRunning`,
      headers: googleKey(endpoint),
      json: {
        instances: [{ prompt: ask.prompt, ...image }],
        parameters: {
          aspectRatio: ask.aspect,
          ...(ask.seconds === null ? {} : { durationSeconds: ask.seconds }),
        },
      },
      maxBytes: limits.json,
    });
    const { name } = yield* readJson(VeoStarted, started.body);
    if (!/^[\w./-]+$/u.test(name)) return yield* failed("unusableAnswer");
    const uri = yield* pollUntil(
      Effect.gen(function* () {
        const read = yield* send(http, {
          url: `${endpoint.address}/${name}`,
          headers: googleKey(endpoint),
          maxBytes: limits.json,
        });
        const operation = yield* readJson(VeoOperation, read.body);
        if (operation.done !== true) return Option.none<string>();
        if (operation.error !== undefined) return yield* failed("refused");

        const found = operation.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        return found === undefined ? yield* failed("unusableAnswer") : Option.some(found);
      }),
      every,
      callTimeouts.film,
    );
    // The video sits on Google's own API, which wants the key; never sent anywhere else.
    const onGoogle = uri.startsWith(`${new URL(endpoint.address).origin}/`);
    const fetched = yield* download(http, uri, limits.video, onGoogle ? googleKey(endpoint) : {});
    return yield* madeOf(fetched.bytes, fetched.contentType ?? "video/mp4", "video", "video/mp4");
  });

// Slideshows -------------------------------------------------------------

const RenderQueued = Schema.Struct({ response: Schema.Struct({ id: Schema.String }) });
const RenderStatus = Schema.Struct({
  response: Schema.Struct({
    status: Schema.String,
    url: Schema.String.pipe(Schema.NullOr, Schema.optional),
  }),
});

const compose = (
  http: PublicHttp["Service"],
  endpoint: Endpoint,
  edit: Schema.JsonObject,
  every: Duration.Input,
) =>
  Effect.gen(function* () {
    if (endpoint.provider !== "shotstack") return yield* failed("notOffered");
    const key = { "x-api-key": Redacted.value(endpoint.key) };
    // The composer's Edit API: the render asked once, then read until it is done or failed.
    const queued = yield* send(http, {
      url: `${endpoint.address}/render`,
      headers: key,
      json: edit,
      maxBytes: limits.json,
    });
    const { id } = (yield* readJson(RenderQueued, queued.body)).response;
    if (!/^[\w-]+$/u.test(id)) return yield* failed("unusableAnswer");
    const url = yield* pollUntil(
      Effect.gen(function* () {
        const read = yield* send(http, {
          url: `${endpoint.address}/render/${id}`,
          headers: key,
          maxBytes: limits.json,
        });
        const { status, url: made } = (yield* readJson(RenderStatus, read.body)).response;
        if (status === "failed") return yield* failed("refused");

        if (status !== "done") return Option.none<string>();
        return Predicate.isString(made) ? Option.some(made) : yield* failed("unusableAnswer");
      }),
      every,
      callTimeouts.compose,
    );
    // The temporary output link holds no key: fetched without one.
    const fetched = yield* download(http, url, limits.video);
    return yield* madeOf(fetched.bytes, fetched.contentType ?? "video/mp4", "video", "video/mp4");
  });

/**
 * The real providers over the guarded client. `pollEvery` is how often a
 * video's operation and a render are read (Gemini's guide says 10 seconds,
 * the composer's 5); the tests read faster.
 */
export const makersOver = (
  options: {
    readonly pollEvery?: { readonly film: Duration.Input; readonly compose: Duration.Input };
    /** What reaches the server's own model: `fetch`, unless a test gives a fake. */
    readonly direct?: PublicHttp["Service"];
  } = {},
) =>
  Layer.effect(
    Makers,
    Effect.gen(function* () {
      const http = yield* PublicHttp;

      const direct = options.direct ?? directHttp;
      const every = options.pollEvery ?? {
        film: Duration.seconds(10),
        compose: Duration.seconds(5),
      };
      // Nothing of a call reaches a span: its address may hold a key, its body the member's words.
      const quiet = <A, E>(effect: Effect.Effect<A, E>) =>
        effect.pipe(Effect.withTracerEnabled(false));
      return Makers.of({
        draw: (endpoint, { prompt, aspect }, options) =>
          quiet(draw(options?.direct === true ? direct : http, http, endpoint, prompt, aspect)),
        speak: (endpoint, { text, voice }) => quiet(speak(http, endpoint, text, voice)),
        transcribe: (endpoint, audio) => quiet(transcribe(http, endpoint, audio)),
        film: (endpoint, ask) => quiet(film(http, endpoint, ask, every.film)),
        compose: (endpoint, edit) => quiet(compose(http, endpoint, edit, every.compose)),
      });
    }),
  );

/** The real providers, as the server runs them. */
export const MakersLive = makersOver();
