import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { contentTag } from "./ContentTag.ts";
import { onEngine, onServer, Swarm } from "./Engine.ts";

/** The role and the database Peal's processes use. */
const user = "peal";
const database = "peal";

/** What the services on the network reach Postgres by. */
export const alias = "postgres";

/** Production's Postgres image, with pgBackRest: built from `packages/peal-docker/postgres.Dockerfile`. */
const dockerfile = fileURLToPath(new URL("../../../peal-docker/postgres.Dockerfile", import.meta.url));

/**
 * The overlay network of Peal's processes: Postgres, the cluster's runners,
 * the Api service, and the telemetry collector they export to. A runner of
 * `ClusterDocker.SwarmPool` joins one network only, so everything a runner
 * reaches is on this one.
 */
export const Network = Effect.gen(function* () {
  const swarm = yield* Swarm;
  return yield* Docker.Network("Network", { driver: "overlay", context: swarm });
});

/**
 * Postgres, declared piece by piece rather than with
 * `ClusterDocker.Database` (stock Postgres): the image is production's, so
 * pgBackRest is there to archive and back up; its data is on a volume that a
 * server's stage keeps when the stack is destroyed; its password is
 * generated once and kept in the stack's state.
 *
 * One database holds everything: Effect Cluster's tables and the models'
 * objects (`alchemy_domain_objects`), which the runners reach as
 * `CLUSTER_DATABASE_URL`, and the projections' own schemas (`short_links`,
 * `audit_logs`, Drizzle's migrations), which the runners' projections write
 * and the Api's queries read. A second database would need a second URL on
 * the runners, and a pool gives them only `CLUSTER_DATABASE_URL`.
 */
export const Postgres = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const network = yield* Network;
  const keep = yield* onServer;
  const password = yield* makeRandom("PostgresPassword", { bytes: 24 });
  const image = yield* Docker.Image("PostgresImage", {
    ...onEngine,
    tag: contentTag(dockerfile),
    // It copies nothing in: its folder is the context.
    build: { context: dirname(dockerfile), dockerfile },
  });
  const data = yield* Docker.Volume("PostgresData", onEngine).pipe(RemovalPolicy.retain(keep));
  const service = yield* Docker.Service("Postgres", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    environment: { POSTGRES_USER: user, POSTGRES_DB: database, POSTGRES_PASSWORD: password },
    // Postgres 18 keeps PGDATA in a versioned folder below this one.
    volumes: [{ hostPath: data.name, containerPath: "/var/lib/postgresql" }],
    networks: [{ name: network.name, aliases: [alias] }],
    // Its volume is on one node.
    placement: { constraints: ["node.role==manager"] },
    // Over TCP: while the image initialises a new database it runs a
    // server on the Unix socket alone, which then shuts down.
    healthcheck: {
      cmd: ["CMD", "pg_isready", "--host=127.0.0.1", `--username=${user}`, `--dbname=${database}`],
      interval: "5s",
      timeout: "5s",
      retries: 5,
      startPeriod: "60s",
    },
    // A clean shutdown spares the next start a crash recovery.
    stopGracePeriod: "60s",
  });
  // Ordered after the service: whoever is given it connects once it exists.
  const url = Output.all(service.name, password).pipe(
    Output.map(([, text]) =>
      Redacted.make(`postgres://${user}:${Redacted.value(text)}@${alias}:5432/${database}`),
    ),
  );
  return { network, url, service };
});

/**
 * Postgres as the cluster's database (`Cluster.Database.fromUrl`). The
 * runners are given its URL as `CLUSTER_DATABASE_URL`, and join its network
 * (the pool's `network`).
 *
 * `fromUrl` is typed for a URL known before the deploy (a `Redacted` or a
 * `Config`); this one is an Output of the deploy, which the database shape
 * it provides takes (`url: Input<Redacted>`), and which `fromUrl` passes on
 * unchanged.
 */
export const Database = Layer.unwrap(
  Effect.gen(function* () {
    if (globalThis.__ALCHEMY_RUNTIME__) {
      // Runners read their database from their own environment.
      return Cluster.Database.fromUrl({ url: Redacted.make("") });
    }
    const { url } = yield* Postgres;
    return Cluster.Database.fromUrl({ url: url as unknown as Redacted.Redacted<string> });
  }),
);
