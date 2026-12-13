import type { LanguageModel } from "effect/ai";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Metric from "effect/Metric";
import * as Stream from "effect/Stream";

/** Bounded AI task label for GenAI metrics and spans (never prompts or completions). */
export type AiTaskKind =
  | "agent"
  | "rewrite"
  | "shorten"
  | "translate"
  | "hashtags"
  | "write"
  | "image"
  | "unknown";

/** Current AI task kind propagated via Fiber context into `languageModelOf` / `illustratorOf`. */
export const CurrentAiTask = Context.Reference<AiTaskKind>("peal/ai/CurrentAiTask", {
  defaultValue: () => "agent",
});

/** OpenTelemetry GenAI client operation duration in seconds. */
export const genAiOperationDuration = Metric.histogram("gen_ai.client.operation.duration", {
  description: "Duration of GenAI client operations in seconds",
  boundaries: [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 45, 90],
});

/** OpenTelemetry GenAI token usage counter (`gen_ai.token.type`: `input` | `output`). */
export const genAiTokenUsage = Metric.counter("gen_ai.client.token.usage", {
  description: "GenAI input and output token usage",
  incremental: true,
});

/** GenAI errors counter tagged by system, model, task, and error type (never prompt content). */
export const genAiErrors = Metric.counter("peal.ai.errors", {
  description: "GenAI client errors by system, model, task, and error type",
  incremental: true,
});

const boundModel = (model: string): string => model.trim().slice(0, 64) || "unknown";

const errorTagOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    typeof (error as { readonly _tag?: unknown })._tag === "string"
  ) {
    return (error as { readonly _tag: string })._tag.slice(0, 64);
  }
  if (error instanceof Error && error.name !== "") {
    return error.name.slice(0, 64);
  }
  return "UnknownError";
};

interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

interface TokenCount {
  readonly total?: number | undefined;
}

interface UsagePayload {
  readonly inputTokens?: number | TokenCount | undefined;
  readonly outputTokens?: number | TokenCount | undefined;
}

const extractUsage = (usage: UsagePayload | undefined): TokenUsage => {
  if (typeof usage !== "object" || usage === null) {
    return { inputTokens: 0, outputTokens: 0 };
  }
  const input =
    typeof usage.inputTokens === "number"
      ? usage.inputTokens
      : typeof usage.inputTokens?.total === "number"
        ? usage.inputTokens.total
        : 0;
  const output =
    typeof usage.outputTokens === "number"
      ? usage.outputTokens
      : typeof usage.outputTokens?.total === "number"
        ? usage.outputTokens.total
        : 0;
  return {
    inputTokens: Number.isFinite(input) && input > 0 ? input : 0,
    outputTokens: Number.isFinite(output) && output > 0 ? output : 0,
  };
};

/** Records OTel GenAI duration, token usage, and error counters (never prompt or completion content). */
export const recordGenAiOutcome = (input: {
  readonly system: string;
  readonly model: string;
  readonly task: AiTaskKind;
  readonly durationMs: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly errorType?: string;
}): Effect.Effect<void> => {
  const base = {
    "gen_ai.system": input.system,
    "gen_ai.request.model": boundModel(input.model),
    "peal.ai.task": input.task,
  } as const;
  const effects: Array<Effect.Effect<void>> = [
    Metric.update(
      Metric.withAttributes(genAiOperationDuration, {
        ...base,
        ...(input.errorType === undefined ? {} : { "error.type": input.errorType }),
      }),
      Math.max(0, input.durationMs) / 1000,
    ),
  ];
  if (input.inputTokens !== undefined && input.inputTokens > 0) {
    effects.push(
      Metric.update(
        Metric.withAttributes(genAiTokenUsage, { ...base, "gen_ai.token.type": "input" }),
        input.inputTokens,
      ),
    );
  }
  if (input.outputTokens !== undefined && input.outputTokens > 0) {
    effects.push(
      Metric.update(
        Metric.withAttributes(genAiTokenUsage, { ...base, "gen_ai.token.type": "output" }),
        input.outputTokens,
      ),
    );
  }
  if (input.errorType !== undefined) {
    effects.push(
      Metric.update(
        Metric.withAttributes(genAiErrors, { ...base, "error.type": input.errorType }),
        1,
      ),
    );
  }
  return Effect.all(effects, { concurrency: 1, discard: true });
};

/**
 * Wraps a `LanguageModel` with OpenTelemetry GenAI semantic conventions on
 * spans and metrics without ever recording prompts, messages, or completions.
 */
export const instrumentLanguageModel = (
  model: LanguageModel.LanguageModel,
  info: { readonly system: string; readonly model: string },
): LanguageModel.LanguageModel => {
  const observeEffect = <A extends { readonly usage?: UsagePayload | undefined }, E, R>(
    operation: "generate_text" | "generate_object",
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const task = yield* CurrentAiTask;
      const started = yield* Clock.currentTimeMillis;
      const exit = yield* Effect.exit(effect);
      const ended = yield* Clock.currentTimeMillis;
      const durationMs = Math.max(0, ended - started);
      if (Exit.isSuccess(exit)) {
        const usage = extractUsage(
          typeof exit.value === "object" && exit.value !== null && "usage" in exit.value
            ? exit.value.usage
            : undefined,
        );
        yield* Effect.annotateCurrentSpan({
          "gen_ai.system": info.system,
          "gen_ai.request.model": boundModel(info.model),
          "gen_ai.operation.name": operation,
          "gen_ai.usage.input_tokens": usage.inputTokens,
          "gen_ai.usage.output_tokens": usage.outputTokens,
          "peal.ai.task": task,
        });
        yield* recordGenAiOutcome({
          system: info.system,
          model: info.model,
          task,
          durationMs,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        });
      } else {
        const errTag = errorTagOf(exit.cause);
        yield* Effect.annotateCurrentSpan({
          "gen_ai.system": info.system,
          "gen_ai.request.model": boundModel(info.model),
          "gen_ai.operation.name": operation,
          "error.type": errTag,
          "peal.ai.task": task,
        });
        yield* recordGenAiOutcome({
          system: info.system,
          model: info.model,
          task,
          durationMs,
          errorType: errTag,
        });
      }
      return yield* exit;
    }).pipe(Effect.withSpan(`gen_ai.${operation}`));

  const generateText: LanguageModel.LanguageModel["generateText"] = (options: any) =>
    observeEffect("generate_text", model.generateText(options));

  const generateObject: LanguageModel.LanguageModel["generateObject"] = (options) =>
    observeEffect("generate_object", model.generateObject(options));

  const streamText: LanguageModel.LanguageModel["streamText"] = (options: any) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const task = yield* CurrentAiTask;
        const started = yield* Clock.currentTimeMillis;
        let inputTokens = 0;
        let outputTokens = 0;
        yield* Effect.annotateCurrentSpan({
          "gen_ai.system": info.system,
          "gen_ai.request.model": boundModel(info.model),
          "gen_ai.operation.name": "stream_text",
          "peal.ai.task": task,
        });
        return model.streamText(options).pipe(
          Stream.tap((part) => {
            const usage = extractUsage(
              typeof part === "object" && part !== null && "usage" in part ? part.usage : undefined,
            );
            if (usage.inputTokens > 0) inputTokens = usage.inputTokens;
            if (usage.outputTokens > 0) outputTokens = usage.outputTokens;
            return Effect.void;
          }),
          Stream.onExit((exit) =>
            Effect.gen(function* () {
              const ended = yield* Clock.currentTimeMillis;
              const errorType = Exit.isFailure(exit) ? errorTagOf(exit.cause) : undefined;
              yield* Effect.annotateCurrentSpan({
                "gen_ai.usage.input_tokens": inputTokens,
                "gen_ai.usage.output_tokens": outputTokens,
                ...(errorType === undefined ? {} : { "error.type": errorType }),
              });
              yield* recordGenAiOutcome({
                system: info.system,
                model: info.model,
                task,
                durationMs: Math.max(0, ended - started),
                inputTokens,
                outputTokens,
                ...(errorType === undefined ? {} : { errorType }),
              });
            }),
          ),
        );
      }),
    ).pipe(Stream.withSpan("gen_ai.stream_text"));

  return {
    ...model,
    generateText,
    generateObject,
    streamText,
  };
};
