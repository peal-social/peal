import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { Swarm } from "peal-server/Docker/Engine";

/**
 * The telemetry store's network: the collector, Tempo, Loki, Prometheus and
 * Grafana. Internal, so none of them reaches out through it; each reaches
 * the others by the alias it has on it (`tempo`, `loki`, `prometheus`,
 * `otel-collector`), as the configuration files name them.
 */
export const Observability = Effect.gen(function* () {
  const swarm = yield* Swarm;
  return yield* Docker.Network("Observability", { driver: "overlay", internal: true, context: swarm });
});
