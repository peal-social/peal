// The assistant's provider adapters against fakes built from each API's
// documented requests and answers: the guarded client is replaced by a
// handler that checks what was sent and answers as the provider would.
// No real provider is called. Synthetic keys only. Polls run on the live
// clock (`it.live`), every millisecond.
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { Endpoint } from "peal-ai/Models";
import type { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { homeOf } from "peal-domain-assistant/Provider/Catalogue";
import { fakePng, fakeWav, Makers } from "../../src/Assistant/Makers.ts";
import { makersOver, wavOf } from "../../src/Assistant/Providers.ts";
import { OutboundRefused } from "../../src/Outbound/OutboundRefused.ts";
import { PublicHttp, type PublicRequest } from "../../src/Outbound/PublicHttp.ts";

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

type Reply = {
  readonly status: number;
  readonly json?: unknown;
  readonly bytes?: Uint8Array;
  readonly contentType?: string;
};

/** The guarded client over `handle`, every request kept in `sent`. */
const fakeHttp = (handle: (sent: Sent, index: number) => Reply | "refused") => {
  const sent: Array<Sent> = [];
  const layer = Layer.succeed(
    PublicHttp,
    PublicHttp.of({
      send: (request: PublicRequest) =>
        Effect.suspend(() => {
          const entry: Sent = {
            method: request.method,
            url: request.url.toString(),
            headers: request.headers,
            text: request.body === null ? "" : new TextDecoder().decode(request.body),
          };
          sent.push(entry);
          const reply = handle(entry, sent.length - 1);
          if (reply === "refused")
            return Effect.fail(
              new OutboundRefused({ host: request.url.host, reason: "notPublic" }),
            );
          const body =
            reply.bytes ??
            new TextEncoder().encode(reply.json === undefined ? "" : JSON.stringify(reply.json));
          return Effect.succeed({
            status: reply.status,
            headers: {
              "content-type":
                reply.contentType ??
                (reply.bytes === undefined ? "application/json" : "application/octet-stream"),
            },
            body: body.subarray(0, request.maxBytes),
            overflowed: body.byteLength > request.maxBytes,
          });
        }),
    }),
  );
  return {
    sent,
    layer,
    makers: makersOver({ pollEvery: { film: "1 millis", compose: "1 millis" } }).pipe(
      Layer.provide(layer),
    ),
  };
};

const endpointOf = (
  provider: ProviderId,
  model = "model-1",
  address = homeOf[provider] ?? "https://llm.synthetic.example/v1",
): Endpoint => ({
  provider,
  address,
  model,
  key: Redacted.make("synthetic-provider-key"),
});

const run = <A, E>(
  layer: Layer.Layer<Makers>,
  use: (makers: Makers["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const makers = yield* Makers;
    return yield* use(makers);
  }).pipe(Effect.provide(layer));

const failureOf = <A, E extends { readonly reason: string }>(effect: Effect.Effect<A, E>) =>
  effect.pipe(Effect.match({ onSuccess: () => "made", onFailure: (failure) => failure.reason }));

describe("images", () => {
  it.effect(
    "asks the images API for one image of the aspect's size, and keeps the base64 answer",
    () =>
      Effect.gen(function* () {
        const { sent, makers } = fakeHttp(() => ({
          status: 200,
          json: { created: 1, data: [{ b64_json: Base64.encode(fakePng) }] },
        }));
        const made = yield* run(makers, (m) =>
          m.draw(endpointOf("openai", "image-model-1"), {
            prompt: "A lighthouse",
            aspect: "portrait",
          }),
        );
        assert.strictEqual(made.contentType, "image/png");
        assert.deepStrictEqual(made.bytes, fakePng);
        assert.strictEqual(sent[0]?.url, "https://api.openai.com/v1/images/generations");
        assert.strictEqual(sent[0]?.headers["authorization"], "Bearer synthetic-provider-key");
        assert.deepStrictEqual(JSON.parse(sent[0]?.text ?? ""), {
          model: "image-model-1",
          prompt: "A lighthouse",
          n: 1,
          size: "1024x1536",
        });
      }),
  );

  it.effect(
    "reaches Google's under its OpenAI-compatible path, and fetches an image answered by address without the key",
    () =>
      Effect.gen(function* () {
        const { sent, makers } = fakeHttp((_, index) =>
          index === 0
            ? {
                status: 200,
                json: { data: [{ url: "https://files.synthetic.example/image-1.png" }] },
              }
            : { status: 200, bytes: fakePng, contentType: "image/png" },
        );
        const made = yield* run(makers, (m) =>
          m.draw(endpointOf("google"), { prompt: "A lighthouse", aspect: "square" }),
        );
        assert.strictEqual(made.contentType, "image/png");
        assert.strictEqual(
          sent[0]?.url,
          "https://generativelanguage.googleapis.com/v1beta/openai/images/generations",
        );
        assert.strictEqual(sent[1]?.url, "https://files.synthetic.example/image-1.png");
        assert.isUndefined(sent[1]?.headers["authorization"]);
      }),
  );

  it.effect(
    "asks fal at its own address with its key scheme, and downloads the image it links",
    () =>
      Effect.gen(function* () {
        const { sent, makers } = fakeHttp((_, index) =>
          index === 0
            ? {
                status: 200,
                json: {
                  images: [
                    { url: "https://fal.media/files/image.jpg", content_type: "image/jpeg" },
                  ],
                },
              }
            : {
                status: 200,
                bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
                contentType: "image/jpeg",
              },
        );
        const made = yield* run(makers, (m) =>
          m.draw(endpointOf("fal", "fal-ai/flux/dev"), {
            prompt: "A lighthouse",
            aspect: "landscape",
          }),
        );
        assert.strictEqual(made.contentType, "image/jpeg");
        assert.strictEqual(sent[0]?.url, "https://fal.run/fal-ai/flux/dev");
        assert.strictEqual(sent[0]?.headers["authorization"], "Key synthetic-provider-key");
        assert.deepStrictEqual(JSON.parse(sent[0]?.text ?? ""), {
          prompt: "A lighthouse",
          image_size: "landscape_16_9",
          num_images: 1,
        });
      }),
  );

  it.effect(
    "reaches the server's own model straight, and still fetches an image it answers by address through the guard",
    () =>
      Effect.gen(function* () {
        const operator: Array<string> = [];
        const direct = PublicHttp.of({
          send: (request) =>
            Effect.sync(() => {
              operator.push(request.url.toString());
              const body = new TextEncoder().encode(
                JSON.stringify({ data: [{ url: "https://files.synthetic.example/image-2.png" }] }),
              );
              return {
                status: 200,
                headers: { "content-type": "application/json" },
                body,
                overflowed: false,
              };
            }),
        });
        const guarded = fakeHttp(() => ({ status: 200, bytes: fakePng, contentType: "image/png" }));
        const makers = makersOver({ direct }).pipe(Layer.provide(guarded.layer));
        const made = yield* run(makers, (m) =>
          m.draw(
            endpointOf("openai-compatible", "image-model-1", "http://10.0.0.5:8080/v1"),
            { prompt: "A lighthouse", aspect: "square" },
            { direct: true },
          ),
        );
        assert.strictEqual(made.contentType, "image/png");
        assert.deepStrictEqual(operator, ["http://10.0.0.5:8080/v1/images/generations"]);
        assert.deepStrictEqual(
          guarded.sent.map(({ url }) => url),
          ["https://files.synthetic.example/image-2.png"],
        );
      }),
  );

  it.effect("says why it made nothing, by status alone", () =>
    Effect.gen(function* () {
      const reasons = yield* Effect.forEach(
        [401, 402, 404, 302, 429, 500, 400] as const,
        (status) =>
          failureOf(
            run(
              fakeHttp(() => ({ status, json: { error: { message: "synthetic" } } })).makers,
              (m) => m.draw(endpointOf("openai"), { prompt: "A lighthouse", aspect: "square" }),
            ),
          ),
        { concurrency: 1 },
      );
      assert.deepStrictEqual(reasons, [
        "settingsRefused",
        "settingsRefused",
        "settingsRefused",
        "redirected",
        "unreachable",
        "unreachable",
        "refused",
      ]);
      const refused = yield* failureOf(
        run(fakeHttp(() => "refused").makers, (m) =>
          m.draw(endpointOf("openai"), { prompt: "x", aspect: "square" }),
        ),
      );
      assert.strictEqual(refused, "addressRefused");
      const empty = yield* failureOf(
        run(fakeHttp(() => ({ status: 200, json: { data: [] } })).makers, (m) =>
          m.draw(endpointOf("openai"), { prompt: "x", aspect: "square" }),
        ),
      );
      assert.strictEqual(empty, "unusableAnswer");
      const notImage = yield* failureOf(
        run(
          fakeHttp(() => ({
            status: 200,
            json: { data: [{ b64_json: Base64.encode(new TextEncoder().encode("not an image")) }] },
          })).makers,
          (m) => m.draw(endpointOf("openai"), { prompt: "x", aspect: "square" }),
        ),
      );
      assert.strictEqual(notImage, "unusableAnswer");
    }),
  );
});

describe("voice-overs", () => {
  it.effect("asks OpenAI's speech API for an MP3 in the voice named, or its own", () =>
    Effect.gen(function* () {
      const { sent, makers } = fakeHttp(() => ({
        status: 200,
        bytes: Uint8Array.from([0x49, 0x44, 0x33]),
        contentType: "audio/mpeg",
      }));
      const made = yield* run(makers, (m) =>
        m.speak(endpointOf("openai", "speech-model-1"), { text: "Welcome", voice: null }),
      );
      assert.strictEqual(made.contentType, "audio/mpeg");
      assert.strictEqual(sent[0]?.url, "https://api.openai.com/v1/audio/speech");
      assert.deepStrictEqual(JSON.parse(sent[0]?.text ?? ""), {
        model: "speech-model-1",
        input: "Welcome",
        voice: "alloy",
        response_format: "mp3",
      });
    }),
  );

  it.effect("asks ElevenLabs for the voice by id, its key in its own header", () =>
    Effect.gen(function* () {
      const { sent, makers } = fakeHttp(() => ({
        status: 200,
        bytes: Uint8Array.from([0x49, 0x44, 0x33]),
        contentType: "audio/mpeg",
      }));
      yield* run(makers, (m) =>
        m.speak(endpointOf("elevenlabs", "eleven_multilingual_v2"), {
          text: "Welcome",
          voice: "voice-1",
        }),
      );
      assert.strictEqual(
        sent[0]?.url,
        "https://api.elevenlabs.io/v1/text-to-speech/voice-1?output_format=mp3_44100_128",
      );
      assert.strictEqual(sent[0]?.headers["xi-api-key"], "synthetic-provider-key");
      assert.isUndefined(sent[0]?.headers["authorization"]);
      assert.deepStrictEqual(JSON.parse(sent[0]?.text ?? ""), {
        text: "Welcome",
        model_id: "eleven_multilingual_v2",
      });
    }),
  );

  it.effect("wraps Gemini's raw speech in a WAV file", () =>
    Effect.gen(function* () {
      const pcm = new Uint8Array(480);
      const { sent, makers } = fakeHttp(() => ({
        status: 200,
        json: {
          candidates: [
            {
              content: {
                parts: [
                  { inlineData: { mimeType: "audio/L16;rate=24000", data: Base64.encode(pcm) } },
                ],
              },
            },
          ],
        },
      }));
      const made = yield* run(makers, (m) =>
        m.speak(endpointOf("google", "speech-model-1"), { text: "Welcome", voice: "Puck" }),
      );
      assert.strictEqual(made.contentType, "audio/wav");
      assert.deepStrictEqual(made.bytes, wavOf(pcm, 24_000));
      assert.strictEqual(
        sent[0]?.url,
        "https://generativelanguage.googleapis.com/v1beta/models/speech-model-1:generateContent",
      );
      assert.strictEqual(sent[0]?.headers["x-goog-api-key"], "synthetic-provider-key");
      const body = JSON.parse(sent[0]?.text ?? "");
      assert.strictEqual(
        body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
        "Puck",
      );
    }),
  );

  it.effect("a provider this server has no adapter for asks nothing", () =>
    Effect.gen(function* () {
      const { sent, makers } = fakeHttp(() => ({ status: 200 }));
      const failure = yield* failureOf(
        run(makers, (m) => m.speak(endpointOf("fal"), { text: "Welcome", voice: null })),
      );
      assert.strictEqual(failure, "notOffered");
      assert.strictEqual(sent.length, 0);
    }),
  );
});

describe("transcripts", () => {
  it.effect("sends the file to the transcriptions API as a form, and reads its text", () =>
    Effect.gen(function* () {
      const { sent, makers } = fakeHttp(() => ({
        status: 200,
        json: { text: "Welcome to the shop.", language: "english" },
      }));
      const read = yield* run(makers, (m) =>
        m.transcribe(endpointOf("groq", "whisper-model-1"), {
          bytes: fakeWav,
          contentType: "audio/wav",
        }),
      );
      assert.deepStrictEqual(read, { text: "Welcome to the shop.", language: "english" });
      assert.strictEqual(sent[0]?.url, "https://api.groq.com/openai/v1/audio/transcriptions");
      assert.match(sent[0]?.headers["content-type"] ?? "", /^multipart\/form-data; boundary=/u);
      assert.include(sent[0]?.text, 'name="model"\r\n\r\nwhisper-model-1');
      assert.include(sent[0]?.text, 'name="file"; filename="audio.wav"');
    }),
  );

  it.effect("ElevenLabs' speech-to-text answers its language code", () =>
    Effect.gen(function* () {
      const { sent, makers } = fakeHttp(() => ({
        status: 200,
        json: { text: "Bonjour", language_code: "fra" },
      }));
      const read = yield* run(makers, (m) =>
        m.transcribe(endpointOf("elevenlabs", "scribe_v1"), {
          bytes: fakeWav,
          contentType: "audio/wav",
        }),
      );
      assert.deepStrictEqual(read, { text: "Bonjour", language: "fra" });
      assert.strictEqual(sent[0]?.url, "https://api.elevenlabs.io/v1/speech-to-text");
      assert.include(sent[0]?.text, 'name="model_id"\r\n\r\nscribe_v1');
    }),
  );
});

const mp4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

describe("videos", () => {
  it.live(
    "starts a Veo prediction, reads its operation until done, and downloads the video with the key on Google's own API",
    () =>
      Effect.gen(function* () {
        const operation = "models/video-model-1/operations/op-1";
        const { sent, makers } = fakeHttp((_, index) => {
          if (index === 0) return { status: 200, json: { name: operation } };
          if (index === 1) return { status: 200, json: { name: operation, done: false } };
          if (index === 2) {
            return {
              status: 200,
              json: {
                name: operation,
                done: true,
                response: {
                  generateVideoResponse: {
                    generatedSamples: [
                      {
                        video: {
                          uri: "https://generativelanguage.googleapis.com/v1beta/files/video-1:download?alt=media",
                        },
                      },
                    ],
                  },
                },
              },
            };
          }
          return { status: 200, bytes: mp4, contentType: "video/mp4" };
        });
        const made = yield* run(makers, (m) =>
          m.film(endpointOf("google", "video-model-1"), {
            prompt: "A lighthouse",
            aspect: "9:16",
            seconds: 8,
            firstFrame: null,
          }),
        );
        assert.strictEqual(made.contentType, "video/mp4");
        assert.strictEqual(
          sent[0]?.url,
          "https://generativelanguage.googleapis.com/v1beta/models/video-model-1:predictLongRunning",
        );
        assert.deepStrictEqual(JSON.parse(sent[0]?.text ?? ""), {
          instances: [{ prompt: "A lighthouse" }],
          parameters: { aspectRatio: "9:16", durationSeconds: 8 },
        });
        assert.strictEqual(
          sent[1]?.url,
          `https://generativelanguage.googleapis.com/v1beta/${operation}`,
        );
        assert.strictEqual(sent[3]?.headers["x-goog-api-key"], "synthetic-provider-key");
      }),
  );

  it.live(
    "an operation the provider failed is refused, and xAI's videos are not offered here",
    () =>
      Effect.gen(function* () {
        const { makers } = fakeHttp((_, index) =>
          index === 0
            ? { status: 200, json: { name: "operations/op-2" } }
            : { status: 200, json: { done: true, error: { code: 3 } } },
        );
        const ask = {
          prompt: "A lighthouse",
          aspect: "16:9" as const,
          seconds: null,
          firstFrame: null,
        };
        const googleFailure = yield* failureOf(
          run(makers, (m) => m.film(endpointOf("google"), ask)),
        );
        assert.strictEqual(googleFailure, "refused");
        const xaiFailure = yield* failureOf(run(makers, (m) => m.film(endpointOf("xai"), ask)));
        assert.strictEqual(xaiFailure, "notOffered");
      }),
  );
});

describe("slideshows", () => {
  it.live(
    "renders an edit once, reads the render until done, and downloads the video without the key",
    () =>
      Effect.gen(function* () {
        const { sent, makers } = fakeHttp((_, index) => {
          if (index === 0)
            return {
              status: 201,
              json: {
                success: true,
                message: "Created",
                response: { id: "render-1", message: "Render Successfully Queued" },
              },
            };
          if (index === 1)
            return {
              status: 200,
              json: { success: true, response: { id: "render-1", status: "rendering" } },
            };
          if (index === 2) return { status: 503 };
          if (index === 3)
            return {
              status: 200,
              json: {
                success: true,
                response: {
                  id: "render-1",
                  status: "done",
                  url: "https://cdn.synthetic.example/render-1.mp4",
                },
              },
            };
          return { status: 200, bytes: mp4, contentType: "video/mp4" };
        });
        const edit = { timeline: { tracks: [] }, output: { format: "mp4", resolution: "1080" } };
        const made = yield* run(makers, (m) => m.compose(endpointOf("shotstack", "edit"), edit));
        assert.strictEqual(made.contentType, "video/mp4");
        assert.strictEqual(sent[0]?.url, "https://api.shotstack.io/edit/v1/render");
        assert.strictEqual(sent[0]?.headers["x-api-key"], "synthetic-provider-key");
        assert.deepStrictEqual(JSON.parse(sent[0]?.text ?? ""), edit);
        assert.strictEqual(sent[1]?.url, "https://api.shotstack.io/edit/v1/render/render-1");
        // A poll that failed for now is borne.
        assert.strictEqual(sent[4]?.url, "https://cdn.synthetic.example/render-1.mp4");
        assert.isUndefined(sent[4]?.headers["x-api-key"]);
      }),
  );

  it.live("a failed render is refused; a 402 says the account's settings are wrong", () =>
    Effect.gen(function* () {
      const failedRender = fakeHttp((_, index) =>
        index === 0
          ? { status: 201, json: { response: { id: "render-2" } } }
          : { status: 200, json: { response: { id: "render-2", status: "failed" } } },
      );
      const renderFailure = yield* failureOf(
        run(failedRender.makers, (m) => m.compose(endpointOf("shotstack"), {})),
      );
      assert.strictEqual(renderFailure, "refused");
      const noCredits = fakeHttp(() => ({ status: 402, json: { message: "synthetic" } }));
      const creditsFailure = yield* failureOf(
        run(noCredits.makers, (m) => m.compose(endpointOf("shotstack"), {})),
      );
      assert.strictEqual(creditsFailure, "settingsRefused");
    }),
  );
});
