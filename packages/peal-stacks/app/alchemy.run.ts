import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import PealApi from "peal-server/Docker/PealApi";
import { Postgres } from "peal-server/Docker/Postgres";
import { Collector } from "./src/Collector.ts";
import { Grafana } from "./src/Grafana.ts";
import { Loki } from "./src/Loki.ts";
import { Prometheus } from "./src/Prometheus.ts";
import { App } from "./src/Stack.ts";
import { Tempo } from "./src/Tempo.ts";

/** Where a service's published port is reached from this machine. */
const published = (ports: ReadonlyArray<{ readonly external?: number | undefined }>) =>
  `http://localhost:${ports[0]?.external ?? "unpublished"}`;

/**
 * The App stack: Peal's server on a one-node Docker swarm. Postgres, the
 * cluster's two runners hosting both models, the Api service in front of
 * them, and the telemetry stack they export to (the collector, Tempo, Loki,
 * Prometheus, Grafana). Run it through the package's Nx targets, which give
 * each checkout its own stage (README.md).
 */
export default App.make(
  {
    providers: Layer.mergeAll(Docker.providers(), Cluster.providers()),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const postgres = yield* Postgres;
    yield* Collector;
    yield* Tempo;
    yield* Loki;
    yield* Prometheus;
    const grafana = yield* Grafana;
    const api = yield* PealApi;
    return {
      // The ports the swarm actually published, as it reports them.
      url: api.ports.pipe(Output.map(published)),
      grafana: grafana.ports.pipe(Output.map(published)),
      api: api.name,
      postgres: postgres.service.name,
    };
  }),
);
