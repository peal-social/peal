import { tmpdir } from "node:os";
import * as Docker from "@alchemy.run/docker";
import type * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import {
  type AxiomExport,
  axiomTokenVariable,
  collectorConfigText,
  type OperatorExport,
  type OperatorHeader,
  operatorHeaderVariable,
  parseOperatorHeaders,
  parseTraceSamplePercent,
  postgresMetricsPasswordVariable,
} from "peal-server/Docker/CollectorConfig";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { MemoryBudget, goMemoryLimit } from "peal-server/Docker/Memory";
import { pealDockerfileText } from "peal-server/Docker/PealDocker";
import {
  alias as postgresAlias,
  databaseName,
  metricsUser,
  Postgres,
} from "peal-server/Docker/Postgres";
import { Settings } from "peal-server/Docker/Settings";
import { sharedFolder, writeShared } from "peal-server/Docker/SharedFiles";
import { steadyBuild } from "peal-server/Docker/SteadyBuild";
import { collectorAlias } from "peal-server/Telemetry";

/**
 * Where a server's stage sends at Axiom: the Telemetry stage of the same
 * kind's edge, datasets and ingest token, the token from its outputs
 * (`alchemy.run.ts`). Without it, as on a developer's or a self-hoster's
 * stage, nothing goes to Axiom.
 */
export interface AxiomIngest extends AxiomExport {
  readonly token: Output.Output<Redacted.Redacted<string>>;
}

export const AxiomIngest = Context.Reference<AxiomIngest | undefined>(
  "peal/stacks/app/AxiomIngest",
  {
    defaultValue: () => undefined,
  },
);

/**
 * The collector's image (`packages/peal-docker/collector.Dockerfile`):
 * OpenTelemetry's contrib build with its configuration inside, so the
 * image is all a server's engine needs. The
 * image has no shell, and a swarm service's health check always runs
 * through one (Alchemy passes it as Docker's `--health-cmd`): BusyBox,
 * static, is its `/bin/sh` and its `wget`.
 */
const collectorDockerfile = pealDockerfileText("collector");

/**
 * Where a stage's telemetry goes: Axiom's datasets on Peal's own server
 * stages (`AxiomIngest`), and the OTLP endpoint
 * `PEAL_TELEMETRY_OTLP_ENDPOINT` names, with the headers of
 * `PEAL_TELEMETRY_OTLP_HEADERS`, on any stage. Neither, and the stage runs
 * no collector (`sendsAnywhere`).
 */
export interface TelemetryDestinations {
  readonly axiom: AxiomIngest | undefined;
  readonly operator:
    | (OperatorExport & { readonly values: ReadonlyArray<OperatorHeader> })
    | undefined;
}

/** The stage's telemetry destinations, from the deploy's settings and the Telemetry stage's outputs. */
export const telemetryDestinations = Effect.gen(function* () {
  const axiom = yield* AxiomIngest;
  const endpoint = yield* Config.option(Config.String("PEAL_TELEMETRY_OTLP_ENDPOINT")).pipe(
    Effect.orDie,
  );
  const headersText = yield* Config.option(Config.Redacted("PEAL_TELEMETRY_OTLP_HEADERS")).pipe(
    Effect.orDie,
  );

  const values = headersText.pipe(
    Option.map(Redacted.value),
    Option.getOrUndefined,
    parseOperatorHeaders,
  );
  const operator =
    Option.isSome(endpoint) && endpoint.value.trim() !== ""
      ? { endpoint: endpoint.value.trim(), headers: values.map((header) => header.name), values }
      : undefined;
  return { axiom, operator } satisfies TelemetryDestinations;
});

/**
 * Dedicated overlay network for edge web services (`Web`, `Blog`, `DocsServer`)
 * to export OTLP telemetry to `otel-collector` without joining Postgres's network.
 */
export const TelemetryNetwork = Effect.gen(function* () {
  const swarm = yield* Swarm;
  return yield* Docker.Network("TelemetryNetwork", {
    driver: "overlay",
    context: swarm,
  });
});

/**
 * The OpenTelemetry collector: it takes the OTLP export of the Api service,
 * of the runners and of the backups' scheduler on their network, where
 * they reach it as `otel-collector`, and sends it on: on Peal's own stages
 * to Axiom, with the stage's ingest token; on any stage, to the operator's
 * own endpoint (`TelemetryDestinations`). The stack keeps no telemetry
 * store of its own. Every record names its stage and none keeps a client's
 * address (`peal-server/Docker/CollectorConfig`).
 *
 * On a server it also reads the host's disk, memory and load from the
 * host's root, mounted read-only at `/hostfs`, which the disk and memory
 * monitors read, and takes the disks' health a dedicated server's timer
 * posts through its container.
 */
export const Collector = (destinations: TelemetryDestinations) =>
  Effect.gen(function* () {
    const engine = yield* Engine;
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    const budget = yield* MemoryBudget;
    const { stage } = yield* Stack;
    const postgres = yield* Postgres;
    const app = postgres.network;
    const telemetry = yield* TelemetryNetwork;
    const { axiom } = destinations;
    const operator =
      destinations.operator === undefined
        ? undefined
        : { endpoint: destinations.operator.endpoint, headers: destinations.operator.headers };
    const operatorHeaders = destinations.operator?.values ?? [];

    const sampleSetting = yield* Config.option(
      Config.String("PEAL_TELEMETRY_TRACE_SAMPLE_PCT"),
    ).pipe(Effect.orDie);
    const traceSamplePercent = sampleSetting.pipe(Option.getOrUndefined, parseTraceSamplePercent);

    const config = collectorConfigText({
      telemetry: settings.telemetry,
      memoryMiB: budget.processes.collector,
      stage,
      axiom: axiom === undefined ? undefined : { edgeUrl: axiom.edgeUrl, datasets: axiom.datasets },
      operator,
      traceSamplePercent,
      postgres: {
        endpoint: `${postgresAlias}:5432`,
        username: metricsUser,
        database: databaseName,
        passwordVariable: postgresMetricsPasswordVariable,
      },
    });
    const dockerfile = yield* collectorDockerfile;
    const path = yield* Path.Path;
    const tag = (yield* Effect.flatMap(Digest.Digest, (digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(dockerfile + config)),
    ).pipe(Effect.provide(Digest.layerWebCrypto))).slice(0, 16);
    const folder = yield* sharedFolder(path.join(tmpdir(), `peal-collector-${tag}`));
    yield* writeShared(path.join(folder, "config.yaml"), config);
    // The text of its Dockerfile in peal-docker, copied into the context:
    // with the Dockerfile outside it, a server's engine gave the image a
    // new id though nothing had changed, rolling its service.
    yield* writeShared(path.join(folder, "Dockerfile"), dockerfile);
    const image = yield* Docker.Image("CollectorImage", {
      ...engine,
      name: "peal-collector",
      tag,
      build: {
        context: folder,
        dockerfile: path.join(folder, "Dockerfile"),
        options: steadyBuild(),
      },
    });

    // The secrets travel in the service's environment, which the
    // configuration names: never in the image or the file.
    const secrets: Record<
      string,
      Output.Output<Redacted.Redacted<string>> | Redacted.Redacted<string>
    > = {};
    secrets[postgresMetricsPasswordVariable] = postgres.metricsRole.password;
    if (axiom !== undefined) secrets[axiomTokenVariable] = axiom.token;
    if (operator !== undefined) {
      operatorHeaders.forEach((header, index) => {
        secrets[operatorHeaderVariable(index)] = Redacted.make(header.value);
      });
    }

    return yield* Docker.Service("Collector", {
      context: swarm,
      image: image.imageRef,
      replicas: 1,
      // Its `memory_limiter` holds the pipelines below this (`CollectorConfig`).
      environment: { ...goMemoryLimit(budget, "collector"), ...secrets },
      networks: [
        { name: app.name, aliases: [collectorAlias] },
        { name: telemetry.name, aliases: [collectorAlias] },
      ],
      volumes:
        settings.telemetry === "production"
          ? [{ hostPath: "/", containerPath: "/hostfs", readOnly: true }]
          : [],
      readOnlyRootFs: true,
      healthcheck: {
        cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:13133/"],
        interval: "10s",
        timeout: "5s",
        retries: 5,
        startPeriod: "30s",
      },
    });
  });
