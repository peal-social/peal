import { assert, describe, it } from "@effect/vitest";
import { Platform, type Main, type PlatformProps } from "alchemy/Platform";
import type { Resource } from "alchemy/Resource";
import { createHostRuntimeContext, type HostRuntimeContext } from "alchemy/Runtime/Process";
import type { ServerHost } from "alchemy/Runtime/ServerHost";
import { Stack } from "alchemy/Stack";
import { inMemoryState } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CollectorRuns, ExportToCollector } from "../src/Telemetry.ts";

// Where a stage runs a collector, a plan binds its address onto the Api
// and the runners (`ALCHEMY_OTEL_EXPORTERS`); where it runs none (no Axiom,
// no operator's endpoint), it binds nothing, and the processes export
// nothing rather than fail against a collector that is not there.

interface ProcessProps extends PlatformProps {
  main?: string;
}

interface Process extends Resource<
  "Test.TelemetryProcess",
  ProcessProps,
  { ok: boolean },
  never,
  never
> {}

const Process: Platform<Process, ServerHost, Main<ServerHost>, HostRuntimeContext> = Platform(
  "Test.TelemetryProcess",
  {
    createRuntimeContext: createHostRuntimeContext("Test.TelemetryProcess"),
  },
);

const boundOf = Schema.decodeUnknownSync(
  Schema.Struct({ env: Schema.Record(Schema.String, Schema.Unknown) }),
);

const declared = (runs: boolean) =>
  Process(
    "Api",
    { main: "api.ts" },
    Effect.succeed({}).pipe(Effect.provide(ExportToCollector("peal-api"))),
  ).pipe(
    Effect.map(boundOf),
    Effect.provideService(CollectorRuns, runs),
    Effect.provideService(Stack, {
      name: "App",
      stage: "live_someone_peal",
      resources: {},
      bindings: {},
      actions: {},
    }),
    Effect.provide(inMemoryState()),
  );

describe("a process's export to the stack's collector", () => {
  it.effect("is bound where the stage runs a collector", () =>
    Effect.gen(function* () {
      const { env } = yield* declared(true);
      assert.isDefined(env["ALCHEMY_OTEL_EXPORTERS"]);
    }),
  );

  it.effect("is not bound where the stage runs none", () =>
    Effect.gen(function* () {
      const { env } = yield* declared(false);
      assert.isUndefined(env["ALCHEMY_OTEL_EXPORTERS"]);
      assert.isUndefined(env["ALCHEMY_OTEL_SERVICE_NAME"]);
    }),
  );
});
