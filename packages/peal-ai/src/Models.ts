import * as AI from "@alchemy.run/ai";
import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat";
import * as OpenAiImages from "@effect/ai-openai/Generated";
import { AiError, LanguageModel } from "effect/ai";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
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
import * as Stream from "effect/Stream";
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

/** Reasoning effort level forwarded to providers that support it (Anthropic `output_config.effort`). */
export const EffortLevel = Schema.Literals(["low", "medium", "high", "max", "xhigh"]);
export type EffortLevel = typeof EffortLevel.Type;

/**
 * Where one language model or image model is reached: a provider of the
 * assistant's catalogue, its address, the model's name there, its key,
 * opened for the call alone, and an optional reasoning effort level.
 */
export interface Endpoint {
  readonly provider: ProviderId;
  readonly address: string;
  readonly model: string;
  readonly key: Redacted.Redacted<string>;
  readonly effort?: EffortLevel;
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
      ? AnthropicLanguageModel.layer({
          model: endpoint.model,
          ...(endpoint.effort !== undefined
            ? { config: { output_config: { effort: endpoint.effort } } }
            : {}),
        }).pipe(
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

const exhaustionPattern =
  /credit balance|insufficient_quota|quota|rate.?limit|overloaded|usage.?limit/i;

/**
 * Whether a failure from the primary text model should rotate the call to the
 * configured fallback provider: rate limits, quota/credit exhaustion, provider
 * outages/overload, or retryable transport failures. Never rotates on content
 * policy refusals or caller-level invalid prompts.
 */
export const shouldRotateToFallback = (error: unknown): error is AiError.AiError => {
  if (!AiError.isAiError(error)) return false;
  switch (error.reason._tag) {
    case "RateLimitError":
    case "QuotaExhaustedError":
    case "InternalProviderError":
      return true;
    case "NetworkError":
      return error.reason.isRetryable;
    case "InvalidRequestError":
    case "UnknownError":
      return exhaustionPattern.test(error.message);
    default:
      return false;
  }
};

/**
 * Wraps a primary `LanguageModel` with an automatic fallback `LanguageModel`
 * used when the primary fails with rate-limit, quota/credit exhaustion, or
 * provider-availability errors. For streaming calls, rotates only when the
 * primary fails before emitting any part.
 */
export const withFallbackLanguageModel = (
  primary: LanguageModel.LanguageModel,
  fallback: LanguageModel.LanguageModel,
): LanguageModel.LanguageModel => {
  const generateText = ((options: never) =>
    (primary.generateText(options) as Effect.Effect<unknown, AiError.AiError>).pipe(
      Effect.catchIf(shouldRotateToFallback, (error) =>
        Effect.logWarning("Primary AI writer unavailable; rotating to fallback writer", {
          reason: error.reason._tag,
        }).pipe(Effect.andThen(() => fallback.generateText(options))),
      ),
    )) as unknown as LanguageModel.LanguageModel["generateText"];

  const callGenerateObject = (
    model: LanguageModel.LanguageModel,
  ): ((options: unknown) => Effect.Effect<unknown, AiError.AiError>) =>
    model.generateObject as unknown as (
      options: unknown,
    ) => Effect.Effect<unknown, AiError.AiError>;

  const generateObject = ((options: unknown) =>
    callGenerateObject(primary)(options).pipe(
      Effect.catchIf(shouldRotateToFallback, (error) =>
        Effect.logWarning("Primary AI writer unavailable; rotating to fallback writer", {
          reason: error.reason._tag,
        }).pipe(Effect.andThen(() => callGenerateObject(fallback)(options))),
      ),
    )) as unknown as LanguageModel.LanguageModel["generateObject"];

  const streamText = ((options: never) =>
    Stream.unwrap(
      Effect.sync(() => {
        let emitted = false;
        return (primary.streamText(options) as Stream.Stream<unknown, AiError.AiError>).pipe(
          Stream.tap(() =>
            Effect.sync(() => {
              emitted = true;
            }),
          ),
          Stream.catchIf(
            (error): error is AiError.AiError => !emitted && shouldRotateToFallback(error),
            (error) =>
              Stream.unwrap(
                Effect.logWarning("Primary AI writer unavailable; rotating to fallback writer", {
                  reason: error.reason._tag,
                }).pipe(Effect.as(fallback.streamText(options))),
              ),
          ),
        );
      }),
    )) as unknown as LanguageModel.LanguageModel["streamText"];

  return {
    ...primary,
    generateText,
    generateObject,
    streamText,
  };
};

/** The server's setting named a provider the assistant does not know, or one that writes no text. */
export class UnknownProvider extends Schema.TaggedError<
  UnknownProvider,
  { readonly brand: unique symbol }
>()("UnknownProvider", {
  setting: Schema.String,
}) {}

/**
 * The server's own model for a use, from its settings: `PEAL_AI_PROVIDER`,
 * `PEAL_AI_API_KEY`, `PEAL_AI_MODEL` and `PEAL_AI_BASE_URL` for text,
 * `PEAL_AI_IMAGE_*` for images. None when the provider is unset: the
 * server then has no model for that use (the `Off` terms), and a workspace
 * may connect its own.
 */
const serverEndpoint = (
  prefix: "PEAL_AI" | "PEAL_AI_FALLBACK" | "PEAL_AI_IMAGE",
  use: "text" | "image",
) =>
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
    let effort: EffortLevel | undefined;
    if (use === "text") {
      const rawEffort = yield* Config.option(Config.String(`${prefix}_EFFORT`));
      if (Option.isSome(rawEffort) && rawEffort.value.trim() !== "") {
        const decoded = Schema.decodeUnknownOption(EffortLevel)(rawEffort.value.trim());
        if (Option.isNone(decoded)) {
          return yield* new UnknownProvider({ setting: `${prefix}_EFFORT` });
        }
        effort = decoded.value;
      }
    }
    return Option.some<Endpoint>({
      provider: provider.value,
      address,
      model,
      key,
      ...(effort === undefined ? {} : { effort }),
    });
  });

/** The server's text model, from `PEAL_AI_*`; none when `PEAL_AI_PROVIDER` is unset. */
export const serverWriter = serverEndpoint("PEAL_AI", "text");

/** Optional fallback text model, from `PEAL_AI_FALLBACK_*`; used when the primary is rate-limited or out of quota. */
export const serverWriterFallback = serverEndpoint("PEAL_AI_FALLBACK", "text");

/** The server's image model, from `PEAL_AI_IMAGE_*`; none when `PEAL_AI_IMAGE_PROVIDER` is unset. */
export const serverIllustrator = serverEndpoint("PEAL_AI_IMAGE", "image");

/** What an image model made: the image's bytes and their type. */
export interface Drawing {
  readonly data: Uint8Array;
  readonly mediaType: string;
}

/** The image model refused or failed, for this reason: never what the provider said. */
export class DrawingFailed extends Schema.TaggedError<
  DrawingFailed,
  { readonly brand: unique symbol }
>()("DrawingFailed", {
  reason: Schema.Literals(["refused", "unreachable", "unusableAnswer"]),
}) {}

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
          const errorType = Exit.isFailure(exit) ? "DrawingFailed" : undefined;
          yield* Effect.annotateCurrentSpan({
            "gen_ai.system": endpoint.provider,
            "gen_ai.request.model": endpoint.model,
            "gen_ai.operation.name": "generate_image",
            "peal.ai.task": "image",
            ...(errorType === undefined ? {} : { "error.type": errorType }),
          });
          yield* recordGenAiOutcome({
            system: endpoint.provider,
            model: endpoint.model,
            task: "image",
            durationMs: Math.max(0, ended - started),
            ...(errorType === undefined ? {} : { errorType }),
          });
          return yield* exit;
        }),
      };
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
