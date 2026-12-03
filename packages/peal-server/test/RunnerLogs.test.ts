import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { exportingRootLines } from "../src/Telemetry.ts";

// A runner's bootstrap logs with the pretty console logger alone, and what
// it builds at its root (its own lines, Effect Cluster's sharding, the
// gateway) logged to `docker service logs` only: the logs had no `peal-runner`
// line after a deploy whose models had nothing to say (2026-12-01). The
// runner's exporters now add their loggers to the root's set, but for the
// gateway's line per call. Here a stand-in collector logger takes the
// OTLP one's place.

/** A logger that keeps each message it gets, as text. */
const recorder = () => {
  const lines: Array<string> = [];
  const logger = Logger.make((options) => {
    const message =
      Array.isArray(options.message) && options.message.length === 1
        ? options.message[0]
        : options.message;
    lines.push(String(message));
  });
  return { lines, logger };
};

describe("a runner's lines", () => {
  it.effect(
    "reach the collector from the bootstrap's root, once from the models, and never as the gateway's line per call",
    () =>
      Effect.gen(function* () {
        const stdout = recorder();
        const collector = recorder();
        // The process telemetry: the root's loggers and the collector's, as `provideProcessTelemetry` merges them.
        const telemetry = Logger.layer([collector.logger], { mergeWithExisting: true });
        const root = new Set<Logger.Logger<unknown, unknown>>([stdout.logger]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const built = yield* telemetry.pipe(exportingRootLines, Layer.build);
            // What the bootstrap builds later, at its root.
            yield* Effect.logInfo("Effect Cluster runner 10.0.2.55:34431: cron AdsPurge");
            yield* Effect.logInfo("Sent HTTP response").pipe(
              Effect.annotateLogs({ "http.status": 200 }),
            );
            yield* Effect.logWarning("Sharding: runner unreachable");
            // A model's line, under the exporters' own loggers.
            yield* Effect.logInfo("backfill run-pass view:Roster ready").pipe(
              Effect.provideContext(built),
            );
          }).pipe(Effect.provideService(Logger.CurrentLoggers, root)),
        );
        assert.deepStrictEqual(collector.lines, [
          "Effect Cluster runner 10.0.2.55:34431: cron AdsPurge",
          "Sharding: runner unreachable",
          "backfill run-pass view:Roster ready",
        ]);
        assert.deepStrictEqual(stdout.lines, [
          "Effect Cluster runner 10.0.2.55:34431: cron AdsPurge",
          "Sent HTTP response",
          "Sharding: runner unreachable",
          "backfill run-pass view:Roster ready",
        ]);
      }),
  );

  it.effect("leave the root's loggers alone when the telemetry adds none", () =>
    Effect.gen(function* () {
      const stdout = recorder();
      const root = new Set<Logger.Logger<unknown, unknown>>([stdout.logger]);
      yield* Layer.empty.pipe(
        exportingRootLines,
        Layer.build,
        Effect.scoped,
        Effect.provideService(Logger.CurrentLoggers, root),
      );
      assert.deepStrictEqual([...root], [stdout.logger]);
    }),
  );
});
