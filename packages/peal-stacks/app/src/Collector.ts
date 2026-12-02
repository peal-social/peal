import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Docker from "@alchemy.run/docker";
import { Stack } from "alchemy/Stack";
import type * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import {
  axiomTokenVariable,
  collectorConfigText,
  operatorHeaderVariable,
  parseOperatorHeaders,
} from "peal-server/Docker/CollectorConfig";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { goMemoryLimit } from "peal-server/Docker/Memory";
import { Network } from "peal-server/Docker/Postgres";
import { Settings } from "peal-server/Docker/Settings";
import { sharedFolder, writeShared } from "peal-server/Docker/SharedFiles";
import { steadyBuild } from "peal-server/Docker/SteadyBuild";
import { collectorAlias } from "peal-server/Telemetry";
import { telemetrySettings } from "peal-stacks-telemetry/Settings";
import { Observability } from "./Observability.ts";

/**
 * A server's stage's ingest token at Axiom, from the Telemetry stack's
 * outputs (`alchemy.run.ts`). Without it, as on a developer's or a
 * self-hoster's stage, nothing goes to Axiom.
 */
export interface AxiomIngest {
  readonly token: Output.Output<Redacted.Redacted<string>>;
}

export const AxiomIngest = Context.Reference<AxiomIngest | undefined>("peal/stacks/app/AxiomIngest", {
  defaultValue: () => undefined,
});

/**
 * The collector's image: OpenTelemetry's contrib build with its
 * configuration inside, so the image is all a server's engine needs. The
 * image has no shell, and a swarm service's health check always runs
 * through one (Alchemy passes it as Docker's `--health-cmd`): BusyBox,
 * static, is its `/bin/sh` and its `wget`.
 */
export const collectorDockerfile = [
  "# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b",
  "FROM busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS busybox",
  "FROM otel/opentelemetry-collector-contrib:0.165.0@sha256:e40d61f10c9a617cca1ffd1be4d7e2b3a4b0f0001798ff07e58cabe82e618cea",
  "COPY --from=busybox /bin/busybox /bin/sh",
  "COPY --from=busybox /bin/busybox /bin/wget",
  "COPY config.yaml /etc/otelcol-contrib/config.yaml",
  "",
].join("\n");

/**
 * The OpenTelemetry collector: it takes the OTLP export of the Api service
 * and of the runners on their network, where they reach it as
 * `otel-collector`, and writes traces to Tempo, logs to Loki and metrics to
 * Prometheus on the telemetry store's network. On Peal's own stages it
 * also sends all three to Axiom, with the stage's ingest token; on any
 * stage, to the OTLP endpoint `PEAL_TELEMETRY_OTLP_ENDPOINT` names, with
 * the headers of `PEAL_TELEMETRY_OTLP_HEADERS`. Every record names its
 * stage (`peal-server/Docker/CollectorConfig`).
 *
 * On a server it also reads the host's disk, memory and load from the
 * host's root, mounted read-only at `/hostfs`, which the disk-space alert
 * reads.
 */
export const Collector = Effect.gen(function* () {
  const engine = yield* Engine;
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  const { stage } = yield* Stack;
  const app = yield* Network;
  const store = yield* Observability;
  const axiom = yield* AxiomIngest;
  const endpoint = yield* Config.option(Config.String("PEAL_TELEMETRY_OTLP_ENDPOINT")).pipe(Effect.orDie);
  const headersText = yield* Config.option(Config.Redacted("PEAL_TELEMETRY_OTLP_HEADERS")).pipe(Effect.orDie);
  const operatorHeaders = parseOperatorHeaders(Option.getOrUndefined(Option.map(headersText, Redacted.value)));
  const operator =
    Option.isSome(endpoint) && endpoint.value.trim() !== ""
      ? { endpoint: endpoint.value.trim(), headers: operatorHeaders.map((header) => header.name) }
      : undefined;

  const config = collectorConfigText({
    telemetry: settings.telemetry,
    stage,
    axiom: axiom === undefined ? undefined : { edgeUrl: telemetrySettings.edgeUrl, datasets: {
      traces: telemetrySettings.datasets.traces.name,
      logs: telemetrySettings.datasets.logs.name,
      metrics: telemetrySettings.datasets.metrics.name,
    } },
    operator,
  });
  const tag = createHash("sha256").update(collectorDockerfile).update(config).digest("hex").slice(0, 16);
  const folder = yield* Effect.sync(() => {
    const path = join(tmpdir(), `peal-collector-${tag}`);
    sharedFolder(path);
    writeShared(join(path, "config.yaml"), config);
    writeShared(join(path, "Dockerfile"), collectorDockerfile);
    return path;
  });
  const image = yield* Docker.Image("CollectorImage", {
    ...engine,
    name: "peal-collector",
    tag,
    build: { context: folder, dockerfile: join(folder, "Dockerfile"), options: steadyBuild() },
  });

  // The secrets travel in the service's environment, which the
  // configuration names: never in the image or the file.
  const secrets: Record<string, Output.Output<Redacted.Redacted<string>> | Redacted.Redacted<string>> = {};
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
    environment: { ...goMemoryLimit("collector"), ...secrets },
    networks: [
      { name: app.name, aliases: [collectorAlias] },
      { name: store.name, aliases: [collectorAlias] },
    ],
    volumes:
      settings.telemetry === "production" ? [{ hostPath: "/", containerPath: "/hostfs", readOnly: true }] : [],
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
