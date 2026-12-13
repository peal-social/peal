import { assert, describe, it } from "@effect/vitest";
import { LanguageModel } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import {
  CurrentAiTask,
  genAiErrors,
  genAiOperationDuration,
  genAiTokenUsage,
  instrumentLanguageModel,
  recordGenAiOutcome,
} from "../src/Telemetry.ts";

describe("peal-ai Telemetry", () => {
  it.effect("records OTel GenAI metrics on generateText without capturing prompt content", () =>
    Effect.gen(function* () {
      const fake: LanguageModel.LanguageModel = {
        [LanguageModel.TypeId]: LanguageModel.TypeId,
        generateText: (): Effect.Effect<any> =>
          Effect.succeed({
            text: "SECRET_COMPLETION_BODY",
            usage: { inputTokens: { total: 42 }, outputTokens: { total: 18 } },
          }),
        generateObject: (): Effect.Effect<any, any> =>
          Effect.fail({ _tag: "ProviderRateLimited", message: "SECRET_PROMPT_TEXT" }),
        streamText: (): Stream.Stream<any> =>
          Stream.succeed({
            usage: { inputTokens: 10, outputTokens: 5 },
          }),
      };

      const wrapped = instrumentLanguageModel(fake, {
        system: "anthropic",
        model: "claude-sonnet-4-5",
      });

      const inBefore = yield* Metric.value(
        Metric.withAttributes(genAiTokenUsage, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "rewrite",
          "gen_ai.token.type": "input",
        }),
      );
      const outBefore = yield* Metric.value(
        Metric.withAttributes(genAiTokenUsage, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "rewrite",
          "gen_ai.token.type": "output",
        }),
      );
      const durBefore = yield* Metric.value(
        Metric.withAttributes(genAiOperationDuration, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "rewrite",
        }),
      );

      yield* wrapped
        .generateText({ prompt: "SECRET_USER_PROMPT" } as never)
        .pipe(Effect.provideService(CurrentAiTask, "rewrite"));

      const inAfter = yield* Metric.value(
        Metric.withAttributes(genAiTokenUsage, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "rewrite",
          "gen_ai.token.type": "input",
        }),
      );
      const outAfter = yield* Metric.value(
        Metric.withAttributes(genAiTokenUsage, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "rewrite",
          "gen_ai.token.type": "output",
        }),
      );
      const durAfter = yield* Metric.value(
        Metric.withAttributes(genAiOperationDuration, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "rewrite",
        }),
      );

      assert.strictEqual(inAfter.count - inBefore.count, 42);
      assert.strictEqual(outAfter.count - outBefore.count, 18);
      assert.strictEqual(durAfter.count - durBefore.count, 1);

      const errBefore = yield* Metric.value(
        Metric.withAttributes(genAiErrors, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "hashtags",
          "error.type": "ProviderRateLimited",
        }),
      );

      yield* recordGenAiOutcome({
        system: "anthropic",
        model: "claude-sonnet-4-5",
        task: "hashtags",
        durationMs: 125,
        errorType: "ProviderRateLimited",
      });

      const errAfter = yield* Metric.value(
        Metric.withAttributes(genAiErrors, {
          "gen_ai.system": "anthropic",
          "gen_ai.request.model": "claude-sonnet-4-5",
          "peal.ai.task": "hashtags",
          "error.type": "ProviderRateLimited",
        }),
      );
      assert.strictEqual(errAfter.count - errBefore.count, 1);
    }),
  );

  it.effect(
    "emits gen_ai.stream_text spans with token usage and extracts error tags via Cause.squash without capturing prompts",
    () =>
      Effect.gen(function* () {
        const spans: Array<Tracer.Span> = [];
        const tracer = Tracer.make({
          span(options) {
            const span = Tracer.nativeTracer.span(options);
            spans.push(span);
            return span;
          },
        });

        const fake: LanguageModel.LanguageModel = {
          [LanguageModel.TypeId]: LanguageModel.TypeId,
          generateText: (): Effect.Effect<any> =>
            Effect.succeed({
              text: "SECRET_COMPLETION_BODY",
              usage: { inputTokens: { total: 10 }, outputTokens: { total: 5 } },
            }),
          generateObject: (): Effect.Effect<any, any> =>
            Effect.fail({ _tag: "ProviderRateLimited", message: "SECRET_PROMPT_TEXT" }),
          streamText: (): Stream.Stream<any> =>
            Stream.succeed({
              text: "SECRET_STREAM_CHUNK",
              usage: { inputTokens: 25, outputTokens: 12 },
            }),
        };

        const wrapped = instrumentLanguageModel(fake, {
          system: "openai",
          model: "gpt-4.1-mini",
        });

        yield* Stream.runDrain(wrapped.streamText({ prompt: "SECRET_STREAM_PROMPT" })).pipe(
          Effect.provideService(CurrentAiTask, "agent"),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        const streamSpan = spans.find((s) => s.name === "gen_ai.stream_text");
        assert.isDefined(streamSpan);
        assert.strictEqual(streamSpan?.attributes.get("gen_ai.system"), "openai");
        assert.strictEqual(streamSpan?.attributes.get("gen_ai.request.model"), "gpt-4.1-mini");
        assert.strictEqual(streamSpan?.attributes.get("gen_ai.operation.name"), "stream_text");
        assert.strictEqual(streamSpan?.attributes.get("peal.ai.task"), "agent");
        assert.strictEqual(streamSpan?.attributes.get("gen_ai.usage.input_tokens"), 25);
        assert.strictEqual(streamSpan?.attributes.get("gen_ai.usage.output_tokens"), 12);
        const serialized = JSON.stringify(Object.fromEntries(streamSpan?.attributes ?? []));
        assert.notInclude(serialized, "SECRET_STREAM_PROMPT");
        assert.notInclude(serialized, "SECRET_STREAM_CHUNK");

        const exit = yield* wrapped
          .generateObject({
            prompt: "SECRET_PROMPT_TEXT",
            schema: Schema.Struct({ ok: Schema.Boolean }),
          })
          .pipe(
            Effect.provideService(CurrentAiTask, "hashtags"),
            Effect.provideService(Tracer.Tracer, tracer),
            Effect.exit,
          );
        assert.strictEqual(exit._tag, "Failure");
        const failedSpan = spans.find((s) => s.name === "gen_ai.generate_object");
        assert.isDefined(failedSpan);
        assert.strictEqual(failedSpan?.attributes.get("error.type"), "ProviderRateLimited");
      }),
  );
});
