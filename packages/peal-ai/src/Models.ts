import * as AI from "@alchemy.run/ai";
import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat";
import * as OpenAiImages from "@effect/ai-openai/Generated";
import { LanguageModel } from "effect/ai";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { homeOf, offersUse, ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { instrumentLanguageModel, recordGenAiOutcome } from "./Telemetry.ts";

/**
 * The language model Peal writes with: the agent's sessions and the
 * writing tasks run on it. Which LLM answers is the Layer behind it: the
 * server's own (`PEAL_AI_*`), or, round by round, the provider a workspace
 * connected with its own key (the server's `Rounds` wrapper chooses).
 */
export class Writer extends AI.Model<Writer>()("writer") {}

/**
 * What the writer's LLM can take, given with each Layer that answers as the
 * writer (`Writer.layer(languageModel, writerOptions)`).
 */
export const writerOptions = { contextWindow: 128_000, maxTokens: 8192 } as const;

/**
 * Where one language model or image model is reached: a provider of the
 * assistant's catalogue, its address, the model's name there, and its key,
 * opened for the call alone.
 */
export interface Endpoint {
  readonly provider: ProviderId;
  readonly address: string;
  readonly model: string;
  readonly key: Redacted.Redacted<string>;
}

/**
 * The base URL a provider's chat completions are reached at: the address
 * given, Google's OpenAI-compatible path under its own, and every other
 * provider's own address.
 */
const chatAddressOf = (endpoint: Endpoint): string =>
  endpoint.provider === "google" && endpoint.address === homeOf.google
    ? `${endpoint.address}/openai`
    : endpoint.address;

/**
 * A language model on one endpoint: Anthropic's Messages API for
 * `anthropic`, and the chat completions API every other text provider
 * serves (`openai-compatible` included), through Effect AI. The key is
 * sent to that address alone.
 */
export const languageModelOf = (endpoint: Endpoint): Layer.Layer<LanguageModel.LanguageModel> => {
  const base =
    endpoint.provider === "anthropic"
      ? AnthropicLanguageModel.layer({ model: endpoint.model }).pipe(
          Layer.provide(AnthropicClient.layer({ apiKey: endpoint.key, apiUrl: endpoint.address })),
          Layer.provide(FetchHttpClient.layer),
        )
      : OpenAiLanguageModel.layer({ model: endpoint.model }).pipe(
          Layer.provide(
            OpenAiClient.layer({ apiKey: endpoint.key, apiUrl: chatAddressOf(endpoint) }),
          ),
          Layer.provide(FetchHttpClient.layer),
        );
  return Layer.effect(
    LanguageModel.LanguageModel,
    Effect.map(LanguageModel.LanguageModel, (model) =>
      instrumentLanguageModel(model, { system: endpoint.provider, model: endpoint.model }),
    ),
  ).pipe(Layer.provide(base));
};

/** The server's setting named a provider the assistant does not know, or one that writes no text. */
export class UnknownProvider extends Data.TaggedError("UnknownProvider")<{
  readonly setting: string;
}> {}

/**
 * The server's own model for a use, from its settings: `PEAL_AI_PROVIDER`,
 * `PEAL_AI_API_KEY`, `PEAL_AI_MODEL` and `PEAL_AI_BASE_URL` for text,
 * `PEAL_AI_IMAGE_*` for images. None when the provider is unset: the
 * server then has no model for that use (the `Off` terms), and a workspace
 * may connect its own.
 */
const serverEndpoint = (prefix: "PEAL_AI" | "PEAL_AI_IMAGE", use: "text" | "image") =>
  Effect.gen(function* () {
    const named = yield* Config.option(Config.String(`${prefix}_PROVIDER`));
    if (Option.isNone(named) || named.value === "") return Option.none<Endpoint>();
    const provider = Schema.decodeUnknownOption(ProviderId)(named.value);
    if (Option.isNone(provider) || !offersUse(provider.value, use)) {
      return yield* new UnknownProvider({ setting: `${prefix}_PROVIDER` });
    }
    const key = yield* Config.Redacted(`${prefix}_API_KEY`);
    const model = yield* Config.String(`${prefix}_MODEL`);
    const given = yield* Config.option(Config.String(`${prefix}_BASE_URL`));
    const home = homeOf[provider.value];
    const address = Option.isSome(given) && given.value !== "" ? given.value : home;
    if (address === null) return yield* new UnknownProvider({ setting: `${prefix}_BASE_URL` });
    return Option.some<Endpoint>({ provider: provider.value, address, model, key });
  });

/** The server's text model, from `PEAL_AI_*`; none when `PEAL_AI_PROVIDER` is unset. */
export const serverWriter = serverEndpoint("PEAL_AI", "text");

/** The server's image model, from `PEAL_AI_IMAGE_*`; none when `PEAL_AI_IMAGE_PROVIDER` is unset. */
export const serverIllustrator = serverEndpoint("PEAL_AI_IMAGE", "image");

/** What an image model made: the image's bytes and their type. */
export interface Drawing {
  readonly data: Uint8Array;
  readonly mediaType: string;
}

/** The image model refused or failed, for this reason: never what the provider said. */
export class DrawingFailed extends Data.TaggedError("DrawingFailed")<{
  readonly reason: "refused" | "unreachable" | "unusableAnswer";
}> {}

/**
 * The image model Peal draws with: the server's own (`PEAL_AI_IMAGE_*`) or
 * a workspace's, on an endpoint that serves OpenAI's images API
 * (`/images/generations`). Not an `AI.Model`: `@alchemy.run/ai` names
 * language models only, so the image model is a service of its own,
 * behind a Layer the same way.
 */
export class Illustrator extends Context.Service<
  Illustrator,
  {
    readonly draw: (
      prompt: string,
      options: { readonly size: string },
    ) => Effect.Effect<Drawing, DrawingFailed>;
  }
>()("Peal/AI/Illustrator") {}

/** The illustrator on one endpoint, through Effect AI's generated OpenAI client. */
export const illustratorOf = (endpoint: Endpoint): Layer.Layer<Illustrator> =>
  Layer.effect(
    Illustrator,
    Effect.gen(function* () {
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest((request) =>
          request.pipe(
            HttpClientRequest.prependUrl(endpoint.address),
            HttpClientRequest.bearerToken(Redacted.value(endpoint.key)),
          ),
        ),
      );
      const images = OpenAiImages.make(http);
      return {
        draw: Effect.fn("gen_ai.generate_image")(function* (prompt, { size }) {
          const started = yield* Clock.currentTimeMillis;
          const exit = yield* Effect.exit(
            images
              .createImage({
                payload: { prompt, model: endpoint.model, size, n: 1 },
                config: undefined,
              })
              .pipe(
                Effect.catchTag(["HttpClientError", "SchemaError"], () =>
                  Effect.fail(new DrawingFailed({ reason: "unreachable" })),
                ),
                Effect.mapError(() => new DrawingFailed({ reason: "refused" })),
                Effect.flatMap((answer) => {
                  const encoded = answer.data?.[0]?.b64_json;
                  if (encoded === undefined)
                    return Effect.fail(new DrawingFailed({ reason: "unusableAnswer" }));
                  return Effect.mapError(
                    Effect.fromResult(Base64.decode(encoded)),
                    () => new DrawingFailed({ reason: "unusableAnswer" }),
                  );
                }),
                Effect.map((data): Drawing => ({ data, mediaType: "image/png" })),
              ),
          );
          const ended = yield* Clock.currentTimeMillis;
          yield* recordGenAiOutcome({
            system: endpoint.provider,
            model: endpoint.model,
            task: "image",
            durationMs: Math.max(0, ended - started),
            ...(Exit.isFailure(exit) ? { errorType: "DrawingFailed" } : {}),
          });
          return yield* exit;
        }),
      };
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
