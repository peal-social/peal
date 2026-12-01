import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { type Budgeted, goMemoryLimit } from "peal-server/Docker/Memory";
import { ConfigImage } from "./ConfigImage.ts";
import { Observability } from "./Observability.ts";

export interface StoreProps {
  /** Its image's Dockerfile, `images/<image>.Dockerfile`. */
  readonly image: string;
  /** What the others reach it by on the telemetry store's network. */
  readonly alias: string;
  /** Where it keeps its data, on a volume of its own. */
  readonly data: string;
  /** Its health check, run inside its container (through its shell). */
  readonly healthcheck: ReadonlyArray<string>;
  /** Its share of the server's memory (`peal-server/Docker/Memory`), as Go's soft limit. */
  readonly memory: Budgeted;
}

/**
 * One of the telemetry store's services (Tempo, Loki, Prometheus): its
 * image with its configuration, a volume, one task on the node that holds
 * the volume, reached by its alias on the store's network.
 */
export const Store = (id: string, props: StoreProps) =>
  Effect.gen(function* () {
    const swarm = yield* Swarm;
    const network = yield* Observability;
    const image = yield* ConfigImage(`${id}Image`, props.image);
    const engine = yield* Engine;
    const data = yield* Docker.Volume(`${id}Data`, engine);
    return yield* Docker.Service(id, {
      context: swarm,
      image: image.imageRef,
      replicas: 1,
      environment: goMemoryLimit(props.memory),
      volumes: [{ hostPath: data.name, containerPath: props.data }],
      networks: [{ name: network.name, aliases: [props.alias] }],
      placement: { constraints: ["node.role==manager"] },
      // It writes to its volume alone.
      readOnlyRootFs: true,
      healthcheck: { cmd: ["CMD", ...props.healthcheck], interval: "10s", timeout: "5s", retries: 5, startPeriod: "60s" },
    });
  });
