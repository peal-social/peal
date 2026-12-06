import { dirname } from "node:path";
import * as Docker from "@alchemy.run/docker";
import * as Cluster from "@alchemy.run/effect-cluster";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { BackupBucket } from "./Backups.ts";
import { contentTag } from "./ContentTag.ts";
import { Engine, Swarm } from "./Engine.ts";
import { MemoryBudget, postgresMemoryArguments } from "./Memory.ts";
import { pealDockerfile } from "./PealDocker.ts";
import { Settings } from "./Settings.ts";
import { steadyBuild } from "./SteadyBuild.ts";

/** The role and the database Peal's processes use. */
const user = "peal";
const database = "peal";

/** The superuser role Peal's processes, and the backups, sign in as. */
export const databaseUser = user;

/** The main database name Peal's processes and metrics collector connect to. */
export const databaseName = database;

/** Dedicated read-only monitoring role (`pg_monitor`) used by the OTel collector's `postgresql` receiver. */
export const metricsUser = "peal_metrics";

/** What the services on the network reach Postgres by. */
export const alias = "postgres";

/** Production's Postgres image, with pgBackRest: built from `packages/peal-docker/postgres.Dockerfile`. */
export const dockerfile = pealDockerfile("postgres");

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
  return yield* Docker.Network("BlogDatabaseNetwork", {
    driver: "overlay",
    attachable: true,
    context: swarm,
  });
});

/**
 * The platform Postgres's image is built for on a server, which the App
 * stack derives from the Servers stack's architecture, failing the deploy
 * for any but the one Peal's backups were taken on. Unset on a developer's
 * engine: its own.
 */
export const ServerPlatform = Context.Reference<Output.Output<string> | undefined>(
  "peal/Docker/ServerPlatform",
  {
    defaultValue: () => undefined,
  },
);

/** Postgres's image, built once on the stage's engine; the blog's setup runs `psql` from it too. */
export const PostgresImage = Effect.gen(function* () {
  const engine = yield* Engine;
  const platform = yield* ServerPlatform;
  return yield* Docker.Image("PostgresImage", {
    ...engine,
    tag: yield* contentTag(dockerfile),
    // It copies nothing in: its folder is the context.
    build: {
      context: dirname(dockerfile),
      dockerfile,
      options: steadyBuild(),
      ...(platform === undefined ? {} : { platform }),
    },
  });
});

/** The superuser's password, generated once and kept in the stack's state. */
export const PostgresPassword = makeRandom("PostgresPassword", { bytes: 24 });

/**
 * The read-only monitoring role's password, generated once and kept in the
 * stack's state. Logical ID bumped to V2 to rotate the credential after
 * Backups.ts fixed its `ALTER ROLE ... SET` SQL stderr leak.
 */
export const PostgresMetricsPassword = makeRandom("PostgresMetricsPasswordV2", { bytes: 24 });

/**
 * Where a server's stage keeps its backups: the Environment stack's backups
 * bucket and its key, which the App stack provides. Unset on a developer's
 * stage, whose backups go to a volume of its own.
 */
export const BackupRepository = Context.Reference<BackupBucket | undefined>(
  "peal/Docker/BackupRepository",
  {
    defaultValue: () => undefined,
  },
);

/**
 * The weekly full backups pgBackRest keeps: deleted data leaves the
 * backups when the next one is made, so it stays one week longer than
 * these, as the registry of personal data says
 * (`retentionPeriods.backups` in `peal-contract/data-processing`,
 * `test/BackupRetention.test.ts`).
 */
export const fullBackupsKept = 4;

/** pgBackRest's stanza: the one database it backs up. */
export const stanza = "peal";

/** PGDATA, below the volume's mount: Postgres 18 keeps it in a versioned folder. */
export const dataPath = "/var/lib/postgresql/18/docker";

/** Where a developer's stage's repository volume is mounted, pgBackRest's own default. */
export const localRepositoryPath = "/var/lib/pgbackrest";

/**
 * The repository's folder in a server's bucket: apart from `/peal`, where
 * the old release kept its own, so the two never touch each other's
 * stanza.
 */
export const bucketRepositoryPath = "/app-stack";

/**
 * pgBackRest's settings, the same for Postgres (which archives each
 * write-ahead log segment as it fills) and the backups' scheduler
 * (`Backups.ts`), as `PGBACKREST_*` variables: the stanza, the data folder,
 * the repository (the bucket on a server, a volume on a developer's
 * stage), encrypted with a passphrase the stack generates once and keeps in
 * its state (`PEAL_BACKUP_CIPHER_PASS` from the operator's environment
 * wins), four weekly full backups kept with the daily differential ones and
 * the log between them.
 */
export const BackupSettings = Effect.gen(function* () {
  const engine = yield* Engine;
  const settings = yield* Settings;
  const bucket = yield* BackupRepository;
  const given = yield* Config.option(Config.Redacted("PEAL_BACKUP_CIPHER_PASS")).pipe(Effect.orDie);
  const cipherPass =
    given._tag === "Some" ? given.value : yield* makeRandom("BackupCipherPass", { bytes: 32 });
  const volume =
    bucket === undefined
      ? yield* Docker.Volume("PostgresBackupRepository", engine).pipe(
          RemovalPolicy.retain(settings.keepData),
        )
      : undefined;
  const repository =
    bucket === undefined
      ? { PGBACKREST_REPO1_TYPE: "posix", PGBACKREST_REPO1_PATH: localRepositoryPath }
      : {
          PGBACKREST_REPO1_TYPE: "s3",
          PGBACKREST_REPO1_PATH: bucketRepositoryPath,
          PGBACKREST_REPO1_S3_ENDPOINT: bucket.endpoint,
          PGBACKREST_REPO1_S3_BUCKET: bucket.bucket,
          PGBACKREST_REPO1_S3_REGION: "auto",
          PGBACKREST_REPO1_S3_URI_STYLE: "path",
          PGBACKREST_REPO1_S3_KEY: bucket.accessKeyId,
          PGBACKREST_REPO1_S3_KEY_SECRET: bucket.secretAccessKey,
        };
  return {
    environment: {
      PGBACKREST_STANZA: stanza,
      PGBACKREST_PG1_PATH: dataPath,
      PGBACKREST_PG1_USER: user,
      ...repository,
      PGBACKREST_REPO1_CIPHER_TYPE: "aes-256-cbc",
      PGBACKREST_REPO1_CIPHER_PASS: cipherPass,
      PGBACKREST_REPO1_RETENTION_FULL: String(fullBackupsKept),
      PGBACKREST_REPO1_BUNDLE: "y",
      PGBACKREST_REPO1_BLOCK: "y",
      PGBACKREST_COMPRESS_TYPE: "zst",
      PGBACKREST_START_FAST: "y",
      PGBACKREST_LOG_LEVEL_CONSOLE: "info",
      PGBACKREST_LOG_LEVEL_FILE: "off",
    },
    volume,
  };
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
  const metricsPassword = yield* PostgresMetricsPassword;
  const image = yield* PostgresImage;
  const data = yield* Docker.Volume("PostgresData", engine).pipe(
    RemovalPolicy.retain(settings.keepData),
  );
  const backups = yield* BackupSettings;
  // The socket's folder, shared with the backups' scheduler, which reaches
  // Postgres there as pgBackRest does (a backup needs the data folder too).
  const socket = yield* Docker.Volume("PostgresSocket", engine);
  const budget = yield* MemoryBudget;
  const service = yield* Docker.Service("Postgres", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    // Archiving on, a segment at least every 5 minutes, which bounds what a
    // restore can lose. The command is pgBackRest's, set by the scheduler
    // with ALTER SYSTEM (`Backups.ts`): a swarm service's arguments are
    // joined with spaces on an update, which the command has. Its buffers
    // and work memory are its share of the server (`Memory.ts`).
    command: [
      "postgres",
      "-c",
      "archive_mode=on",
      "-c",
      "archive_timeout=300",
      ...postgresMemoryArguments(budget),
    ],
    environment: {
      POSTGRES_USER: user,
      POSTGRES_DB: database,
      POSTGRES_PASSWORD: password,
      ...backups.environment,
    },
    // Postgres 18 keeps PGDATA in a versioned folder below this one.
    volumes: [
      { hostPath: data.name, containerPath: "/var/lib/postgresql" },
      { hostPath: socket.name, containerPath: "/var/run/postgresql" },
      ...(backups.volume === undefined
        ? []
        : [{ hostPath: backups.volume.name, containerPath: localRepositoryPath }]),
    ],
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
  return {
    network,
    blogNetwork,
    url,
    service,
    password,
    metricsRole: { user: metricsUser, password: metricsPassword },
    image,
    data,
    socket,
    backups,
  };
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
