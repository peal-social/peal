import { assert, describe, it } from "@effect/vitest";
import type { LanguageModel } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  CurrentAiTask,
  genAiErrors,
  genAiOperationDuration,
  genAiTokenUsage,
  instrumentLanguageModel,
} from "../src/Telemetry.ts";

describe("peal-ai Telemetry", () => {
  it.effect("records OTel GenAI metrics on generateText without capturing prompt content", () =>
    Effect.gen(function* () {
      const fake = {
        generateText: () =>
          Effect.succeed({
            text: "SECRET_COMPLETION_BODY",
            usage: { inputTokens: { total: 42 }, outputTokens: { total: 18 } },
          }),
        generateObject: () =>
          Effect.fail({ _tag: "ProviderRateLimited", message: "SECRET_PROMPT_TEXT" }),
        streamText: () =>
          Stream.succeed({
            usage: { inputTokens: 10, outputTokens: 5 },
          }),
      } as unknown as LanguageModel.LanguageModel;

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

      yield* wrapped
        .generateObject({
          prompt: "SECRET_USER_PROMPT",
          schema: Schema.Struct({ ok: Schema.String }),
        })
        .pipe(Effect.provideService(CurrentAiTask, "hashtags"), Effect.ignore);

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
});
