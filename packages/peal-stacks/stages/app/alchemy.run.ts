import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as Alchemy from "alchemy";
import * as Command from "alchemy/Command";
import * as Output from "alchemy/Output";
import { Stage } from "alchemy/Stage";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { ServerHost } from "peal-server/Docker/Engine";
import { ServerMemory } from "peal-server/Docker/Memory";
import { BackupRepository, ServerPlatform } from "peal-server/Docker/Postgres";
import { kindOf, StageSettingsOverride } from "peal-server/Docker/Settings";
import { SteadyBuilds } from "peal-server/Docker/SteadyBuild";
import { Environment } from "peal-stacks-environment/Stack";
import { Servers } from "peal-stacks-servers/Stack";
import { telemetrySettings } from "peal-stacks-telemetry/Settings";
import { Telemetry } from "peal-stacks-telemetry/Stack";
import { app } from "./src/App.ts";
import { AxiomIngest } from "./src/Collector.ts";
import { engineMemory } from "./src/EngineMemory.ts";
import { withoutImageSettings } from "./src/ImageSettings.ts";
import { StageSettings } from "./src/Secrets.ts";
import { serverStageSettings } from "./src/Settings.ts";
import { App } from "./src/Stack.ts";

// What the deploy writes for an image (Alchemy's bundles of the Api and
// the runners, the collector's configuration) is copied in with its mode:
// readable by every user whatever the operator's umask, or a service that
// runs as its own user cannot read it (Grafana, production, 2026-12-01).
process.umask(0o022);

/**
 * A server's stage keeps its state where the stacks before it keep theirs,
 * in Cloudflare's encrypted state store, which is also where it reads their
 * outputs; a developer's stage keeps it in `.alchemy/` here.
 */
const state = Layer.unwrap(
  Effect.gen(function* () {
    const stage = yield* Stage;

    // Peal's own servers keep their state at Cloudflare; a developer's stage
    // keeps its state in `.alchemy/` here.
    return kindOf(stage) === "sandbox" || kindOf(stage) === "production"
      ? Cloudflare.state()
      : Alchemy.localState();
  }),
);

/**
 * The App stack: Peal's server on a one-node Docker swarm, one program for
 * every kind of stage (`src/App.ts`), its differences in the stage's
 * settings (`peal-server/Docker/Settings`). Run it through the package's
 * Nx targets, which give each checkout its own stage, or with
 * `--stage sandbox` / `--stage production` from the operator's machine
 * (AGENTS.md).
 */
export default App.make(
  {
    // Command runs what a deploy does on this machine: loading the images it
    // builds here into a server's engine (`peal-server/Docker/ShippedImage`).
    // SteadyBuilds: every build without BuildKit's default attestations, the
    // runners' image included, so a plan that changes nothing updates nothing.
    providers: Layer.mergeAll(
      Docker.providers(),
      Cluster.providers(),
      Command.providers(),
      SteadyBuilds,
    ),
    state,
    secrets: [StageSettings, Alchemy.Secrets.DotEnv(), Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    const kind = kindOf(stage);
    // A developer's stage needs neither the Servers nor the Environment stack.
    // Every process's budget is a share of the memory its engine's host has
    // (`peal-server/Docker/Memory`), read here once, before the plan.
    if (kind === "local") {
      const memory = yield* engineMemory(Effect.undefined);
      return yield* app(undefined).pipe(Effect.provideService(ServerMemory, memory));
    }
    const server = yield* Servers.stage[kind];
    const stageSettings = serverStageSettings(kind);
    // The server's engine, where the Servers stack says SSH reaches it
    // (read from that stack's state now, the plan's values being needed
    // before the plan: the runners' image carries their heap).
    const memory = yield* engineMemory(
      Output.evaluate(server.sshTarget, {}).pipe(Effect.orDie),
    ).pipe(Effect.provideService(StageSettingsOverride, stageSettings));
    const environment = yield* Environment.stage[kind];
    // Typed media bucket credentials and Stripe catalogue outputs from Environment
    // stack outputs, falling back behind any operator override in ConfigProvider.
    const [r2Endpoint, mediaBucket, mediaAccessKeyId, mediaSecretAccessKey, billing] =
      yield* Effect.all(
        [
          Output.evaluate(environment.r2Endpoint, {}).pipe(Effect.orDie),
          Output.evaluate(environment.media.bucket, {}).pipe(Effect.orDie),
          Output.evaluate(environment.media.key.accessKeyId, {}).pipe(Effect.orDie),
          Output.evaluate(environment.media.key.secretAccessKey, {}).pipe(Effect.orDie),
          environment.billing === undefined
            ? Effect.undefined
            : Output.evaluate(environment.billing, {}).pipe(Effect.orDie),
        ],
        { concurrency: 1 },
      );
    const mediaDefaults = ConfigProvider.fromEnv({
      env: {
        PEAL_S3_ENDPOINT: r2Endpoint,
        PEAL_S3_BUCKET: mediaBucket,
        PEAL_S3_ACCESS_KEY_ID: mediaAccessKeyId,
        PEAL_S3_SECRET_ACCESS_KEY: Redacted.value(mediaSecretAccessKey),
        PEAL_S3_REGION: "auto",
        PEAL_S3_KEY_PREFIX: `app-stack-${kind}/`,
        ...(billing === undefined
          ? {}
          : {
              STRIPE_PORTAL_CONFIGURATION: billing.portalConfiguration,
              ...(billing.webhookSecret === undefined
                ? {}
                : { STRIPE_WEBHOOK_SECRET: Redacted.value(billing.webhookSecret) }),
              ...(billing.meterWebhookSecret === undefined
                ? {}
                : { STRIPE_METER_WEBHOOK_SECRET: Redacted.value(billing.meterWebhookSecret) }),
            }),
      },
    });
    const currentConfig = yield* ConfigProvider.ConfigProvider;
    const withMediaDefaults = ConfigProvider.orElse(currentConfig, mediaDefaults);
    // The Telemetry stage of the same kind: its datasets and its ingest token.
    const telemetry = yield* Telemetry.stage[kind];
    const { edgeUrl, datasets } = telemetrySettings[kind];
    return yield* app(environment).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, withMediaDefaults),
      Effect.provideService(StageSettingsOverride, stageSettings),
      Effect.provideService(ServerMemory, memory),
      // The collector sends to the stage's own datasets at Axiom with its
      // token.
      Effect.provideService(AxiomIngest, {
        edgeUrl,
        datasets: {
          traces: datasets.traces.name,
          logs: datasets.logs.name,
          metrics: datasets.metrics.name,
        },
        token: telemetry.ingestToken,
      }),
      // The engine where the Servers stack says SSH reaches it: the address
      // on the sandbox (port 22 open), SSH's own tunnel's host name behind
      // Access on production. PEAL_DOCKER_HOST still wins over it.
      Effect.provideService(
        ServerHost,
        server.sshTarget.pipe(Output.map((target) => Redacted.value(target))),
      ),
      // The backups go to the environment's backups bucket, with its key.
      Effect.provideService(BackupRepository, {
        endpoint: environment.r2Endpoint.pipe(Output.map((url) => new URL(url).host)),
        bucket: environment.backups.bucket,
        accessKeyId: environment.backups.key.accessKeyId,
        secretAccessKey: environment.backups.key.secretAccessKey,
      }),
      // PostgreSQL restores a backup only on the architecture it was taken
      // on: Postgres's image is built for the server's, which must be amd64.
      Effect.provideService(
        ServerPlatform,
        server.architecture.pipe(
          Output.mapEffect((architecture) =>
            architecture === "amd64"
              ? Effect.succeed("linux/amd64")
              : Effect.die(
                  new Error(`The ${kind} server is ${architecture}; Peal's backups are amd64.`),
                ),
          ),
        ),
      ),
    );
  }).pipe(
    // `NODE_ENV` is the runtime image's: never read from this machine, so
    // never bound onto the Api or the runners (`peal-server/Docker/ImageSettings`).
    withoutImageSettings,
  ),
);
