import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { buildPostgresUrl, PEAL_EU_RESIDENCY } from "./eu-config.ts";

export const DAY_SECONDS = 86_400;

export const BACKUP_RETENTION_DAYS = 5;
export const BACKUP_LOCK_DAYS = 4;

const BACKUP_DOCKER_DIR = decodeURIComponent(
  new URL("../docker/postgres-backup", import.meta.url).pathname,
);

const BACKUP_DOCKERFILE_PATH = decodeURIComponent(
  new URL("../docker/postgres-backup/Dockerfile", import.meta.url).pathname,
);

export const makeR2BucketReadWritePolicy = (bucket: Cloudflare.R2.Bucket) =>
  Output.all(bucket.accountId, bucket.bucketName, bucket.jurisdiction).pipe(
    Output.map(([accountId, bucketName, jurisdiction]) => ({
      effect: "allow" as const,
      permissionGroups: [
        "Workers R2 Storage Bucket Item Read" as const,
        "Workers R2 Storage Bucket Item Write" as const,
      ],
      resources: {
        [`com.cloudflare.edge.r2.bucket.${accountId}_${jurisdiction}_${bucketName}`]: "*",
      },
    })),
  );

/**
 * Ensures `PEAL_BACKUP_ENCRYPTION_KEY` never reuses another stage secret.
 * Names only the conflicting variable names in error messages, never values.
 */
export const ensureDistinctBackupKey = (input: {
  readonly backupKey: Redacted.Redacted<string>;
  readonly otherSecrets: readonly (readonly [string, Redacted.Redacted<string>])[];
  readonly stage: string;
}): Effect.Effect<void, { readonly message: string }> => {
  const rawBackupKey = Redacted.value(input.backupKey);

  for (const [otherName, otherSecret] of input.otherSecrets) {
    if (rawBackupKey === Redacted.value(otherSecret)) {
      return Effect.fail({
        message: `PEAL_BACKUP_ENCRYPTION_KEY must not reuse ${otherName} (stage "${input.stage}"). Generate a separate key for database backups.`,
      });
    }
  }

  return Effect.void;
};

/**
 * Derives SigV4 S3 endpoint and credentials from a Cloudflare R2 bucket and a scoped
 * `AccountApiToken` (matching `Cloudflare.R2.S3Credentials`: access key ID is the token ID,
 * secret access key is the SHA-256 hex digest of the token value).
 */
export const deriveR2S3Credentials = (input: {
  readonly bucket: Cloudflare.R2.Bucket;
  readonly digest: Digest.Digest["Service"];
  readonly token: Cloudflare.ApiToken.AccountApiToken;
}) => {
  const s3Endpoint = Output.all(input.bucket.accountId, input.bucket.jurisdiction).pipe(
    Output.map(([accountId, jurisdiction]) =>
      jurisdiction === "default"
        ? `https://${accountId}.r2.cloudflarestorage.com`
        : `https://${accountId}.${jurisdiction}.r2.cloudflarestorage.com`,
    ),
  );
  const s3AccessKeyId = input.token.tokenId.pipe(Output.map(Redacted.make));
  const s3SecretAccessKey = input.token.value.pipe(
    Output.mapEffect((tokenValue) =>
      input.digest
        .digestHex(Digest.sha256, new TextEncoder().encode(Redacted.value(tokenValue)))
        .pipe(Effect.map(Redacted.make)),
    ),
  );

  return {
    s3AccessKeyId,
    s3Endpoint,
    s3SecretAccessKey,
  };
};

interface PostgresBackupInput {
  readonly axiomEnvironment: Readonly<Record<string, Input<string | Redacted.Redacted<string>>>>;
  readonly backupKey: Redacted.Redacted<string>;
  readonly containerLogOptions: Record<string, string>;
  readonly dockerHost: Docker.Context;
  readonly isProd: boolean;
  readonly network: Docker.Network;
  /** The published backup image for `serverImage`. Without one, the Docker host builds it. */
  readonly publishedImage: Option.Option<string>;
  readonly postgres: Docker.Container;
  readonly postgresImage: string;
  readonly postgresPassword: Redacted.Redacted<string>;
  readonly serverImage: string;
  readonly stage: string;
}

/**
 * Builds the backup image on the Docker host, for a server image without a published one: a
 * rollback to an older release, or a deploy by hand. Alchemy builds it again for every plan.
 */
const buildBackupImage = (input: PostgresBackupInput) =>
  Effect.gen(function* () {
    const digest = yield* Digest.Digest;
    const fs = yield* FileSystem.FileSystem;

    const dockerfileContent = yield* fs.readFileString(BACKUP_DOCKERFILE_PATH).pipe(Effect.orDie);
    const imageTagHash = yield* digest.digestHex(
      Digest.sha256,
      new TextEncoder().encode(
        `${dockerfileContent}\0${input.serverImage}\0${input.postgresImage}`,
      ),
    );

    return yield* Docker.Image("PealBackupImage", {
      build: {
        args: {
          PEAL_SERVER_IMAGE: input.serverImage,
          POSTGRES_IMAGE: input.postgresImage,
        },
        context: BACKUP_DOCKER_DIR,
        dockerfile: BACKUP_DOCKERFILE_PATH,
        options: ["--provenance=false"],
      },
      context: input.dockerHost,
      name: `peal-${input.stage}-postgres-backup`,
      tag: imageTagHash.slice(0, 16),
    });
  });

/**
 * Provisions automated, client-side `age`-encrypted PostgreSQL 18 backups for a stage:
 * - EU-resident R2 bucket (`weur`, 5-day lifecycle expiry, 1-day multipart abort, 4-day object lock)
 * - Bucket-scoped R2 S3 API token (only this bucket)
 * - Sidecar Docker image with the backup program of the stage's `PealServer` image on the pinned `postgres:18` digest
 * - Ephemeral `/work` volume and hardened non-root (`999:999`, read-only root, all caps dropped) sidecar container.
 */
export const postgresBackup = (input: PostgresBackupInput) =>
  Effect.gen(function* () {
    const digest = yield* Digest.Digest;

    const bucket = yield* Cloudflare.R2.Bucket("PealBackupBucket", {
      jurisdiction: PEAL_EU_RESIDENCY.cloudflareJurisdiction,
      lifecycleRules: [
        {
          abortMultipartUploadsTransition: { condition: { maxAge: DAY_SECONDS, type: "Age" } },
          enabled: true,
          id: "abort-incomplete-uploads",
          prefix: "",
        },
        {
          deleteObjectsTransition: {
            condition: { maxAge: BACKUP_RETENTION_DAYS * DAY_SECONDS, type: "Age" },
          },
          enabled: true,
          id: "expire-backups",
          prefix: "",
        },
      ],
      locationHint: PEAL_EU_RESIDENCY.cloudflareLocationHint,
      locks: [
        {
          condition: { maxAgeSeconds: BACKUP_LOCK_DAYS * DAY_SECONDS, type: "Age" },
          enabled: true,
          id: "lock-recent-backups",
          prefix: "",
        },
      ],
      name: `peal-${input.stage}-postgres-backups`,
    }).pipe(RemovalPolicy.protect(input.isProd));

    const token = yield* Cloudflare.ApiToken.AccountApiToken("PealBackupS3Token", {
      name: `peal-${input.stage}-r2-backups`,
      policies: [makeR2BucketReadWritePolicy(bucket)],
    });

    const { s3AccessKeyId, s3Endpoint, s3SecretAccessKey } = deriveR2S3Credentials({
      bucket,
      digest,
      token,
    });

    const imageRef = yield* Option.match(input.publishedImage, {
      onNone: () => buildBackupImage(input).pipe(Effect.map((image) => image.imageRef)),
      onSome: Effect.succeed,
    });

    const workVolume = yield* Docker.Volume("PealBackupWork", {
      context: input.dockerHost,
      name: `peal-${input.stage}-backup-work`,
    });

    const axiomLogsEnv: Record<string, Input<string | Redacted.Redacted<string>>> = {};

    for (const key of ["AXIOM_API_TOKEN", "AXIOM_LOGS_DATASET", "AXIOM_OTLP_ENDPOINT"] as const) {
      const value = input.axiomEnvironment[key];

      if (value !== undefined) {
        axiomLogsEnv[key] = value;
      }
    }

    const environment = {
      DATABASE_URL: buildPostgresUrl({
        database: "peal",
        host: "postgres",
        password: input.postgresPassword,
        user: "peal",
      }),
      NODE_ENV: "production",
      PEAL_BACKUP_ENCRYPTION_KEY: input.backupKey,
      PEAL_SERVER_IMAGE: input.serverImage,
      S3_ACCESS_KEY_ID: s3AccessKeyId,
      S3_BUCKET: bucket.bucketName,
      S3_ENDPOINT: s3Endpoint,
      S3_REGION: "auto",
      S3_SECRET_ACCESS_KEY: s3SecretAccessKey,
      ...axiomLogsEnv,
    } satisfies Record<string, Input<string | Redacted.Redacted<string>>>;

    const container = yield* Docker.Container("PealPostgresBackup", {
      capDrop: ["ALL"],
      context: input.dockerHost,
      cpus: 1,
      environment,
      healthcheck: {
        cmd: ["CMD", "peal-backup", "health"],
        interval: "5 minutes",
        retries: 2,
        startPeriod: "15 minutes",
        timeout: "10 seconds",
      },
      image: imageRef,
      init: true,
      labels: {
        "peal.postgres-container-id": input.postgres.id,
        "peal.stage": input.stage,
      },
      logDriver: "json-file",
      logOptions: input.containerLogOptions,
      memory: "1g",
      name: `peal-${input.stage}-postgres-backup`,
      networks: [{ aliases: ["postgres-backup"], name: input.network.name }],
      noNewPrivileges: true,
      pidsLimit: 128,
      readOnlyRootFilesystem: true,
      restart: "unless-stopped",
      start: true,
      stopTimeout: "60 seconds",
      tmpfs: [
        { path: "/tmp", size: "64m" },
        // The base image declares this as a VOLUME; without a mount, Docker leaves an anonymous one per container.
        { path: "/var/lib/postgresql", size: "1m" },
      ],
      user: "999:999",
      volumes: [{ containerPath: "/work", hostPath: workVolume.name }],
    });

    return {
      bucket,
      container,
      token,
      workVolume,
    };
  });
