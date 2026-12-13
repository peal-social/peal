import { assert, describe, it } from "@effect/vitest";
import { AiError, LanguageModel } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  serverWriter,
  serverWriterFallback,
  shouldRotateToFallback,
  withFallbackLanguageModel,
} from "../src/Models.ts";

const readWriter = (env: Record<string, string>) =>
  serverWriter.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

const readFallback = (env: Record<string, string>) =>
  serverWriterFallback.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

const makeStubModel = (handlers: {
  readonly generateText?: (
    options: LanguageModel.ProviderOptions,
  ) => Effect.Effect<Array<any>, AiError.AiError>;
  readonly streamText?: (
    options: LanguageModel.ProviderOptions,
  ) => Stream.Stream<any, AiError.AiError>;
}) =>
  LanguageModel.make({
    generateText: (options) =>
      handlers.generateText?.(options) ?? Effect.succeed([{ type: "text", text: "ok" }]),
    streamText: (options) =>
      handlers.streamText?.(options) ??
      Stream.succeed({ type: "text-delta", id: "1", delta: "ok" }),
  });

const rateLimitError = AiError.make({
  module: "Anthropic",
  method: "generateText",
  reason: AiError.RateLimitError.make({}),
});

const quotaExhaustedError = AiError.make({
  module: "Anthropic",
  method: "generateText",
  reason: AiError.QuotaExhaustedError.make({}),
});

const creditLowError = AiError.make({
  module: "Anthropic",
  method: "generateText",
  reason: AiError.InvalidRequestError.make({
    description: "Your credit balance is too low to access the Anthropic API.",
  }),
});

const contentPolicyError = AiError.make({
  module: "Anthropic",
  method: "generateText",
  reason: AiError.ContentPolicyError.make({ description: "blocked" }),
});

describe("AI server model configuration", () => {
  it.effect("reads PEAL_AI_EFFORT for Anthropic text writers and rejects unknown levels", () =>
    Effect.gen(function* () {
      const configured = yield* readWriter({
        PEAL_AI_PROVIDER: "anthropic",
        PEAL_AI_API_KEY: "sk-ant-synthetic",
        PEAL_AI_MODEL: "claude-haiku-5-5",
        PEAL_AI_EFFORT: "medium",
      });
      assert.isTrue(Option.isSome(configured));
      if (Option.isSome(configured)) {
        assert.strictEqual(configured.value.provider, "anthropic");
        assert.strictEqual(configured.value.model, "claude-haiku-5-5");
        assert.strictEqual(configured.value.effort, "medium");
        assert.strictEqual(Redacted.value(configured.value.key), "sk-ant-synthetic");
      }

      const invalid = yield* readWriter({
        PEAL_AI_PROVIDER: "anthropic",
        PEAL_AI_API_KEY: "sk-ant-synthetic",
        PEAL_AI_MODEL: "claude-haiku-5-5",
        PEAL_AI_EFFORT: "turbo",
      }).pipe(Effect.flip);
      assert.strictEqual(invalid._tag, "UnknownProvider");
      if (invalid._tag === "UnknownProvider") {
        assert.strictEqual(invalid.setting, "PEAL_AI_EFFORT");
      }
    }),
  );

  it.effect("reads optional PEAL_AI_FALLBACK_* for Google Gemini fallback", () =>
    Effect.gen(function* () {
      const emptyFallback = yield* readFallback({});
      assert.isTrue(Option.isNone(emptyFallback));

      const fallback = yield* readFallback({
        PEAL_AI_FALLBACK_PROVIDER: "google",
        PEAL_AI_FALLBACK_API_KEY: "AIza-synthetic",
        PEAL_AI_FALLBACK_MODEL: "gemini-2.5-flash",
      });
      assert.isTrue(Option.isSome(fallback));
      if (Option.isSome(fallback)) {
        assert.strictEqual(fallback.value.provider, "google");
        assert.strictEqual(fallback.value.model, "gemini-2.5-flash");
        assert.strictEqual(
          fallback.value.address,
          "https://generativelanguage.googleapis.com/v1beta",
        );
      }
    }),
  );
});

describe("fallback writer rotation", () => {
  it("classifies rate limit, quota, credit balance, and overload errors as rotatable", () => {
    assert.isTrue(shouldRotateToFallback(rateLimitError));
    assert.isTrue(shouldRotateToFallback(quotaExhaustedError));
    assert.isTrue(shouldRotateToFallback(creditLowError));
    assert.isTrue(
      shouldRotateToFallback(
        AiError.make({
          module: "Anthropic",
          method: "generateText",
          reason: AiError.InternalProviderError.make({ description: "overloaded" }),
        }),
      ),
    );
    assert.isFalse(shouldRotateToFallback(contentPolicyError));
    assert.isFalse(shouldRotateToFallback(new Error("plain error")));
  });

  it.effect(
    "rotates generateText and generateObject to fallback when primary hits usage limits",
    () =>
      Effect.gen(function* () {
        const fallbackCalls = yield* Ref.make(0);
        const primary = yield* makeStubModel({
          generateText: (options) =>
            Effect.fail(options.responseFormat.type === "json" ? rateLimitError : creditLowError),
        });
        const fallback = yield* makeStubModel({
          generateText: (options) =>
            Ref.update(fallbackCalls, (n) => n + 1).pipe(
              Effect.as([
                {
                  type: "text",
                  text:
                    options.responseFormat.type === "json"
                      ? JSON.stringify({ text: "from-google-obj" })
                      : "from-google",
                },
              ]),
            ),
        });

        const model = withFallbackLanguageModel(primary, fallback);
        const textResult = yield* model.generateText({ prompt: "hi" });
        const objResult = yield* model.generateObject({
          prompt: "hi",
          schema: Schema.Struct({ text: Schema.String }),
        });

        assert.strictEqual(textResult.text, "from-google");
        assert.strictEqual(objResult.value.text, "from-google-obj");
        const fallbackCount = yield* Ref.get(fallbackCalls);
        assert.strictEqual(fallbackCount, 2);
      }),
  );

  it.effect("does not rotate on content policy errors", () =>
    Effect.gen(function* () {
      const fallbackCalls = yield* Ref.make(0);
      const primary = yield* makeStubModel({
        generateText: () => Effect.fail(contentPolicyError),
      });
      const fallback = yield* makeStubModel({
        generateText: () =>
          Ref.update(fallbackCalls, (n) => n + 1).pipe(Effect.as([{ type: "text", text: "no" }])),
      });

      const model = withFallbackLanguageModel(primary, fallback);
      const err = yield* model.generateText({ prompt: "hi" }).pipe(Effect.flip);
      assert.strictEqual(err.reason._tag, "ContentPolicyError");
      const fallbackCount = yield* Ref.get(fallbackCalls);
      assert.strictEqual(fallbackCount, 0);
    }),
  );

  it.effect("rotates streamText only when primary fails before emitting chunks", () =>
    Effect.gen(function* () {
      const primaryBeforeChunk = yield* makeStubModel({
        streamText: () => Stream.fail(quotaExhaustedError),
      });
      const fallback = yield* makeStubModel({
        streamText: () => Stream.succeed({ type: "text-delta", id: "1", delta: "fallback-chunk" }),
      });

      const rotated = yield* withFallbackLanguageModel(primaryBeforeChunk, fallback)
        .streamText({ prompt: "hi" })
        .pipe(Stream.runCollect);
      assert.strictEqual(rotated.length, 1);
      assert.strictEqual(rotated[0]?.type, "text-delta");
      if (rotated[0]?.type === "text-delta") {
        assert.strictEqual(rotated[0].delta, "fallback-chunk");
      }

      const primaryMidStream = yield* makeStubModel({
        streamText: () =>
          Stream.concat(
            Stream.succeed({ type: "text-delta", id: "1", delta: "partial" }),
            Stream.fail(rateLimitError),
          ),
      });
      const midErr = yield* withFallbackLanguageModel(primaryMidStream, fallback)
        .streamText({ prompt: "hi" })
        .pipe(Stream.runCollect, Effect.flip);
      assert.strictEqual(midErr.reason._tag, "RateLimitError");
    }),
  );
});
