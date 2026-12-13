import { createHash } from "node:crypto";
import { assert, describe, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import { Platform, type Main, type PlatformProps } from "alchemy/Platform";
import type { Random } from "alchemy/Random";
import type { Resource } from "alchemy/Resource";
import { createHostRuntimeContext, type HostRuntimeContext } from "alchemy/Runtime/Process";
import type { ServerHost } from "alchemy/Runtime/ServerHost";
import { unpackEnvValue } from "alchemy/RuntimeContext";
import { Stack } from "alchemy/Stack";
import { inMemoryState } from "alchemy/State";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  RunnerSettings,
  serverStartUp,
  whileDeployingServer,
} from "../src/Docker/RunnerSettings.ts";
import { placeholderOf, stageSecrets } from "../src/Docker/StageSecrets.ts";
import { digestKeyOf } from "../src/Inbox/InboxSettings.ts";
import { blueskySettings } from "../src/Platforms/Bluesky/BlueskySettings.ts";
import { linkSecretOr } from "../src/PublicUrl.ts";

// What a plan binds onto the server's processes for the secrets a server's
// stage generates. Each process here is an Alchemy host built as the plan
// builds the App stack's: its Construction phase runs under Alchemy's
// provider that binds every `Config` it reads onto it (`Platform.ts`), and
// a pool merges the bindings of every class it hosts (`Cluster.Pool`). The
// Api's start-up (`PealApi.ts`) and a cron's (`cronJob` in `Peal.ts`) each
// declare the models' object host, which binds onto the runners' pool, and
// the cron binds onto that pool itself. A stand-in bound anywhere reaches a
// process as a value anyone can compute.

interface ProcessProps extends PlatformProps {
  main?: string;
}

interface Process extends Resource<
  "Test.StageProcess",
  ProcessProps,
  { ok: boolean },
  never,
  never
> {}

const Process: Platform<
  Process,
  ServerHost | Random["Providers"],
  Main<ServerHost>,
  HostRuntimeContext
> = Platform("Test.StageProcess", {
  createRuntimeContext: createHostRuntimeContext("Test.StageProcess"),
});

/** What a declared process carries of its runtime context: what the plan binds onto it, by setting. */
const Bound = Schema.Struct({ env: Schema.Record(Schema.String, Schema.Unknown) });
type Bound = typeof Bound.Type;
const boundOf = Schema.decodeUnknownSync(Bound);

/** The 32 bytes each `Alchemy.Random` holds once applied, made up for the test. */
const bytesOf = (random: string) =>
  createHash("sha256").update(`synthetic:applied:${random}`).digest("hex");

/** What the plan knows once the stage's randoms are applied: each one's text, by its id. */
const applied = Object.fromEntries(
  stageSecrets.map((secret) => [secret.random, { text: Redacted.make(bytesOf(secret.random)) }]),
);

const Packed = Schema.decodeUnknownSync(Schema.String);

/** A process's bound value of `name`, as the process reads it once the plan is applied. */
const boundValue = (process: Bound, name: string) =>
  Effect.gen(function* () {
    const output = process.env[name];
    if (output === undefined) return undefined;
    const evaluated = yield* Output.evaluate(output, applied).pipe(Effect.orDie);
    const value = unpackEnvValue<unknown>(Packed(evaluated));

    return Redacted.isRedacted(value) ? String(Redacted.value(value)) : String(value);
  });

/** The settings the operator gives a server's stage here: none of its own secrets but one. */
const given = {
  PUBLIC_URL: "https://sandbox.peal.test",
  PEAL_INBOX_DIGEST_KEY: "synthetic-given-digest-key",
} as const;
const givenByName = new Map<string, string>(Object.entries(given));

/** The checks a process's start-up runs, which refuse a public address without their secret. */
const checks = Effect.gen(function* () {
  yield* digestKeyOf;
  yield* linkSecretOr(Redacted.make("synthetic-public-fallback"));
  yield* blueskySettings.pipe(Effect.orDie);
});

/** The models' object host, as `layerObjectHost` declares it: its Construction phase provides the runners' pool. */
const objectHost = (id: string) =>
  Process(id, { main: "objects.ts" }, Effect.succeed({}).pipe(Effect.provide(RunnerSettings))).pipe(
    Effect.map(boundOf),
  );

/** Every process a shape declares, once the plan has built it. */
type Declared = Record<string, Bound>;

const planned = <A, E, R>(declare: Effect.Effect<A, E, R>) =>
  declare.pipe(
    Effect.provideService(Stack, {
      name: "App",
      stage: "sandbox",
      resources: {},
      bindings: {},
      actions: {},
    }),
    Effect.provide(
      Layer.merge(ConfigProvider.layer(ConfigProvider.fromUnknown(given)), inMemoryState()),
    ),
  );

const assertGenerated = (processes: Declared) =>
  Effect.gen(function* () {
    for (const [processName, process] of Object.entries(processes)) {
      for (const secret of stageSecrets) {
        const value = yield* boundValue(process, secret.name);
        assert.notStrictEqual(
          value,
          placeholderOf(secret),
          `${processName} is bound ${secret.name}'s public stand-in`,
        );
        assert.strictEqual(
          value,
          givenByName.get(secret.name) ?? secret.format(bytesOf(secret.random)),
          `${processName}'s ${secret.name}`,
        );
      }
    }
  });

describe("a server's stage's generated secrets, as a plan binds them", () => {
  it.effect(
    "reach the Api, and the runners through the object host its start-up declares, never as a stand-in",
    () =>
      Effect.gen(function* () {
        const declared: Declared = {};
        const apiProcess = yield* Process(
          "Api",
          { main: "api.ts" },
          serverStartUp(
            Effect.gen(function* () {
              declared["ApiObjects"] = yield* objectHost("ApiObjects");
              yield* checks;

              return {};
            }),
          ),
        );
        declared["Api"] = boundOf(apiProcess);
        yield* assertGenerated(declared);
      }).pipe(planned),
  );

  it.effect(
    "reach the runners through each cron, and the object host its jobs declare, never as a stand-in",
    () =>
      Effect.gen(function* () {
        const declared: Declared = {};
        const jobs = Layer.effectDiscard(
          Effect.gen(function* () {
            declared["CronObjects"] = yield* objectHost("CronObjects");
            yield* checks;
          }),
        );
        // `cronJob`'s deploy branch: the jobs and the pool, under `whileDeployingServer`.
        const cronProcess = yield* Process(
          "Cron",
          { main: "cron.ts" },
          Effect.succeed({}).pipe(
            Effect.provide(Layer.merge(jobs, RunnerSettings)),
            whileDeployingServer,
          ),
        );
        declared["Cron"] = boundOf(cronProcess);
        yield* assertGenerated(declared);
      }).pipe(planned),
  );

  it.effect("are never bound as a stand-in, even when a source of `Config` gives one", () =>
    Effect.gen(function* () {
      const token = stageSecrets.find((secret) => secret.name === "PEAL_TOKEN_KEYS");
      assert.isDefined(token);
      if (token === undefined) return;
      const exit = yield* Process(
        "Runners",
        { main: "runners.ts" },
        Effect.succeed({}).pipe(Effect.provide(RunnerSettings)),
      ).pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ ...given, PEAL_TOKEN_KEYS: placeholderOf(token) }),
          ),
        ),
        Effect.exit,
      );
      assert.isTrue(Exit.hasDies(exit));
    }).pipe(planned),
  );
});
