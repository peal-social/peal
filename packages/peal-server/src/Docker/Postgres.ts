import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { contentTag } from "./ContentTag.ts";
import { Engine, Swarm } from "./Engine.ts";
import { Settings } from "./Settings.ts";

/** The role and the database Peal's processes use. */
const user = "peal";
const database = "peal";

/** What the services on the network reach Postgres by. */
export const alias = "postgres";

/** Production's Postgres image, with pgBackRest: built from `packages/peal-docker/postgres.Dockerfile`. */
export const dockerfile = fileURLToPath(new URL("../../../peal-docker/postgres.Dockerfile", import.meta.url));

/**
 * The overlay network of Peal's processes: Postgres, the cluster's runners,
 * the Api service, and the telemetry collector they export to. A runner of
 * `ClusterDocker.SwarmPool` joins one network only, so everything a runner
 * reaches is on this one. Where the stage runs the development services
 * (plain containers, `DevServices.ts`), or a server's mail catcher, it is
 * attachable, so they join it.
 */
export const Network = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  return yield* Docker.Network("Network", {
    driver: "overlay",
    context: swarm,
    ...(settings.devServices || settings.mailCatcher ? { attachable: true } : {}),
  });
});

/**
 * The blog's way to Postgres, and nobody else's: Postgres and the blog
 * (and the one-shot container that makes the blog's role and database).
 * Attachable, for that container.
 */
export const BlogDatabaseNetwork = Effect.gen(function* () {
  const swarm = yield* Swarm;
  return yield* Docker.Network("BlogDatabaseNetwork", { driver: "overlay", attachable: true, context: swarm });
});

/**
 * The platform Postgres's image is built for on a server, which the App
 * stack derives from the Servers stack's architecture, failing the deploy
 * for any but the one Peal's backups were taken on. Unset on a developer's
 * engine: its own.
 */
export const ServerPlatform = Context.Reference<Output.Output<string> | undefined>("peal/Docker/ServerPlatform", {
  defaultValue: () => undefined,
});

/** Postgres's image, built once on the stage's engine; the blog's setup runs `psql` from it too. */
export const PostgresImage = Effect.gen(function* () {
  const engine = yield* Engine;
  const platform = yield* ServerPlatform;
  return yield* Docker.Image("PostgresImage", {
    ...engine,
    tag: contentTag(dockerfile),
    // It copies nothing in: its folder is the context.
    build: { context: dirname(dockerfile), dockerfile, ...(platform === undefined ? {} : { platform }) },
  });
});

/** The superuser's password, generated once and kept in the stack's state. */
export const PostgresPassword = makeRandom("PostgresPassword", { bytes: 24 });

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
 * the runners, and a pool gives them only `CLUSTER_DATABASE_URL`. The blog
 * has a database and a role of its own on the same server (`Blog.ts`).
 */
export const Postgres = Effect.gen(function* () {
  const engine = yield* Engine;
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  const network = yield* Network;
  const blogNetwork = settings.blog ? yield* BlogDatabaseNetwork : undefined;
  const password = yield* PostgresPassword;
  const image = yield* PostgresImage;
  const data = yield* Docker.Volume("PostgresData", engine).pipe(RemovalPolicy.retain(settings.keepData));
  const service = yield* Docker.Service("Postgres", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    environment: { POSTGRES_USER: user, POSTGRES_DB: database, POSTGRES_PASSWORD: password },
    // Postgres 18 keeps PGDATA in a versioned folder below this one.
    volumes: [{ hostPath: data.name, containerPath: "/var/lib/postgresql" }],
    networks: [
      { name: network.name, aliases: [alias] },
      ...(blogNetwork === undefined ? [] : [{ name: blogNetwork.name, aliases: [alias] }]),
    ],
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
  return { network, blogNetwork, url, service, password, image };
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
