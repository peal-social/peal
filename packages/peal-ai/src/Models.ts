import * as AI from "@alchemy.run/ai";
import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat";
import { LanguageModel } from "effect/ai";
import * as Config from "effect/Config";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { homeOf, offersUse, ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { instrumentLanguageModel } from "./Telemetry.ts";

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
class UnknownProvider extends Data.TaggedError("UnknownProvider")<{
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
