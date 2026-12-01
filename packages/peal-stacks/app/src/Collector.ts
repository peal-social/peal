import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { Swarm } from "peal-server/Docker/Engine";
import { goMemoryLimit } from "peal-server/Docker/Memory";
import { Network } from "peal-server/Docker/Postgres";
import { Settings } from "peal-server/Docker/Settings";
import { collectorAlias } from "peal-server/Telemetry";
import { ConfigImage } from "./ConfigImage.ts";
import { Observability } from "./Observability.ts";

/**
 * The OpenTelemetry collector: it takes the OTLP export of the Api service
 * and of the runners on their network, where they reach it as
 * `otel-collector`, and writes traces to Tempo, logs to Loki and metrics to
 * Prometheus on the telemetry store's network.
 *
 * With production's configuration it also reads the host's disk, memory and
 * load from the host's root, mounted read-only at `/hostfs`, which the
 * disk-space alert reads.
 */
export const Collector = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  const app = yield* Network;
  const store = yield* Observability;
  const image = yield* ConfigImage("CollectorImage", "collector");
  return yield* Docker.Service("Collector", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    // Its `memory_limiter` holds the pipelines below this (production's `otel-collector.yaml`).
    environment: goMemoryLimit("collector"),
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
